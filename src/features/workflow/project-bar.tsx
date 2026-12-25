import {
	canEdit,
	type PreparedProject,
	type SessionFiles,
	type StudioSession,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { FileSlot, ProjectSlot } from "@/features/shell/shell";
import { projectLimit } from "@/import-table";
import { ImportTable } from "./import-table";
import type { OpenProject, ProjectControls } from "./open-project";
import { useStudio } from "./studio";

async function read(file: File, limit = projectLimit) {
	if (file.size > limit)
		throw new Error(
			limit === projectLimit
				? "Project file too large."
				: "Choose a station input file up to 2 MB.",
		);
	return new TextDecoder("utf-8", { fatal: true }).decode(
		await file.arrayBuffer(),
	);
}
function Picker({
	label,
	onPick,
}: {
	label: string;
	onPick: (file: File) => void;
}) {
	return (
		<label className="block font-medium">
			{label}
			<input
				type="file"
				accept=".json,application/json"
				className="mt-2 block w-full rounded-lg border border-line p-3 file:mr-3 file:cursor-pointer file:font-semibold file:text-brand"
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					if (file) onPick(file);
				}}
			/>
		</label>
	);
}

function formOpen() {
	return !!document.querySelector(".step form");
}
/** Saves the project in the browser, and offers to export or replace it. It shows nothing
 * for a project without files. */
export function ProjectBar({ project, replace }: ProjectControls) {
	const header = useContext(ProjectSlot);
	const shown = !!useContext(FileSlot);
	const { files } = project.session;
	return (
		files &&
		header &&
		createPortal(
			<div hidden={!shown}>
				<Bar
					key={project.replaced}
					{...project}
					files={files}
					replace={replace}
				/>
			</div>,
			header,
		)
	);
}
function Bar({
	recovery,
	stored,
	replaced,
	session,
	files,
	replace,
}: OpenProject & {
	files: SessionFiles;
	replace: (next: StudioSession) => void;
}) {
	const state = useStudio(session);
	const { document: confirmed } = state;
	const { revision } = state.graph;
	const blocked = !canEdit(state);
	const [storageError, setStorageError] = useState("");
	const menu = useContext(FileSlot);
	const [mode, setMode] = useState<"save" | "open" | "new">("open");
	const [project, setProject] = useState<PreparedProject | undefined>(
		recovery?.project,
	);
	const [input, setInput] = useState<string>();
	const [include, setInclude] = useState(false);

	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);
	const operation = useRef(0);
	const unsavedWrite = useRef<symbol | null>(null);
	useLayoutEffect(
		() => () => {
			unsavedWrite.current = null;
		},
		[],
	);
	useLayoutEffect(() => {
		void confirmed;
		if (blocked || (!replaced && !revision) || recovery) return;
		const write = Symbol();
		unsavedWrite.current = write;
		// Serialize cooperating tabs. Never fall back to an unlocked overwrite.
		async function persist() {
			await navigator.locks.request(files.storageKey, () => {
				if (write !== unsavedWrite.current) return;
				const text = files.serialize();
				if (localStorage.getItem(files.storageKey) !== stored.current) {
					setStorageError(
						"Project changed in another tab. Export your copy before reloading.",
					);
					return;
				}
				localStorage.setItem(files.storageKey, text);
				stored.current = text;
				unsavedWrite.current = null;
				setStorageError("");
			});
		}
		void persist().catch(() => {
			if (write === unsavedWrite.current)
				setStorageError("Local storage unavailable. Export a copy.");
		});
	}, [confirmed, revision, blocked, files, replaced, stored, recovery]);
	const [editingCard, setEditingCard] = useState(false);
	const [pickerKey, setPickerKey] = useState(recovery?.project ? 1 : 0);
	const [inputKey, setInputKey] = useState(0);
	const visible = !!menu;
	const shown = useRef(0);
	useLayoutEffect(() => {
		if (visible && pickerKey !== shown.current) {
			dialog.current?.showModal();
			shown.current = pickerKey;
		}
	}, [visible, pickerKey]);
	useEffect(
		() => () => {
			operation.current++;
		},
		[],
	);
	useLayoutEffect(() => {
		function warn(event: BeforeUnloadEvent) {
			if (storageError || unsavedWrite.current) {
				event.preventDefault();
				event.returnValue = true;
			}
		}
		window.addEventListener("beforeunload", warn);
		return () => {
			window.removeEventListener("beforeunload", warn);
		};
	}, [storageError]);

	function show(action: "save" | "open" | "new") {
		setPickerKey((n) => n + 1);
		setEditingCard(formOpen());
		setMode(action);
		setProject(action === "open" ? recovery?.project : undefined);
		setInput(undefined);
		setInclude(false);

		setError("");
		setBusy(false);
	}
	function cancel() {
		setProject(undefined);
		setInput(undefined);
		setMode("open");
		operation.current++;
		dialog.current?.close();
		menu?.closest("details")?.querySelector("summary")?.focus();
	}
	async function run(action: (id: number) => Promise<void>) {
		const id = ++operation.current;
		setError("");
		setBusy(true);
		try {
			await action(id);
		} catch (reason) {
			if (operation.current === id)
				setError(
					reason instanceof Error && reason.message
						? reason.message
						: "Could not open project.",
				);
		} finally {
			if (operation.current === id) setBusy(false);
		}
	}
	function save() {
		try {
			const text = recovery
				? stored.current
				: files.serialize({ includeData: include });
			if (text === null) throw new Error("No local project to download.");
			const link = document.createElement("a");
			const url = URL.createObjectURL(
				new Blob([text], { type: "application/json" }),
			);
			link.href = url;
			link.download = files.fileName;
			try {
				link.click();
			} finally {
				window.setTimeout(() => URL.revokeObjectURL(url), 30000);
			}
			setError("");
			cancel();
		} catch (reason) {
			setError(
				reason instanceof Error ? reason.message : "Could not export project.",
			);
		}
	}
	const imports =
		mode === "new" ? files : mode === "open" ? project : undefined;
	const primary =
		"rounded-md bg-brand px-4 py-2 font-medium text-white cursor-pointer disabled:opacity-50";
	return (
		<div className="project-bar flex items-center gap-2 text-sm">
			{storageError && <span role="alert">{storageError}</span>}
			{menu &&
				createPortal(
					<>
						{files.create && (
							<button
								type="button"
								className="disclosure disabled:opacity-50"
								disabled={blocked}
								onClick={() => show("new")}
							>
								New Project
							</button>
						)}
						<button
							type="button"
							disabled={blocked}
							className="disclosure disabled:opacity-50"
							onClick={() => show("open")}
						>
							Open Project
						</button>
						<button
							type="button"
							disabled={blocked}
							className="disclosure disabled:opacity-50"
							onClick={() => show("save")}
						>
							Export project
						</button>
					</>,
					menu,
				)}
			<dialog
				ref={dialog}
				aria-label={
					mode === "new"
						? "New workflow"
						: mode === "save"
							? "Export project"
							: "Open Project"
				}
				onCancel={(event) => {
					// A cancelled file picker must leave the project dialog open.
					if (event.target === event.currentTarget) cancel();
				}}
				className="m-auto w-[28rem] max-w-full rounded-2xl bg-white p-6 text-inherit shadow-xl backdrop:bg-slate-900/35"
			>
				<h2 className="mb-4 text-lg font-semibold">
					{mode === "new"
						? "New workflow"
						: mode === "save"
							? "Export project"
							: "Open Project"}
				</h2>
				{editingCard ? (
					<p>Press Enter or Escape in the open field first.</p>
				) : (
					<>
						{mode === "open" && (
							<fieldset key={pickerKey} disabled={busy} className="space-y-4">
								<p>
									Opening replaces the local workflow. Export a copy first to
									keep it.
								</p>
								<Picker
									label="Workflow file"
									onPick={(file) => {
										setInputKey((n) => n + 1);
										setProject(undefined);
										setInput(undefined);
										void run(async (id) => {
											const parsed = files.prepare(await read(file));
											if (operation.current === id) setProject(parsed);
										});
									}}
								/>
								{project?.missingInput && (
									<>
										<p>Missing input · {project.missingInput}</p>
										<Picker
											label={`Reconnect ${project.missingInput} with JSON`}
											onPick={(file) => {
												setInput(undefined);
												void run(async (id) => {
													const text = await read(file, 2_000_000);
													if (operation.current === id) setInput(text);
												});
											}}
										/>
									</>
								)}
							</fieldset>
						)}
						{recovery && (
							<div className="my-4 space-y-2">
								<p>
									Keep a copy of the stored workflow before replacing it.
									Download it as stored, without reconnecting data.
								</p>
								<button
									type="button"
									className="disclosure"
									disabled={busy}
									onClick={save}
								>
									Download stored workflow
								</button>
							</div>
						)}
						{mode === "save" && !recovery && (
							<div className="my-4 space-y-3">
								<p className="text-muted">
									Workflow only keeps code, including literals and comments.
									External rows must be reconnected.
								</p>
								{files.dataLabel && (
									<label className="flex gap-2 rounded-lg border border-line p-3">
										<input
											type="checkbox"
											checked={include}
											disabled={busy}
											onChange={(e) => setInclude(e.currentTarget.checked)}
										/>
										Include data · {files.dataLabel}
									</label>
								)}
								<button
									type="button"
									disabled={busy}
									className={primary}
									onClick={save}
								>
									Download project
								</button>
							</div>
						)}
						{mode === "new" && (
							<>
								<p className="my-4 text-muted">
									Replace the current local workflow with an empty canvas.
									Export a copy first to keep it.
								</p>
								<button
									className={primary}
									type="button"
									disabled={busy}
									onClick={() =>
										void run(async (id) => {
											if (!files.create) return;
											const next = await files.create();
											if (
												operation.current !== id ||
												session.read() !== state
											) {
												next.close();
												return;
											}
											replace(next);
										})
									}
								>
									Start empty
								</button>
							</>
						)}
						{(imports?.paste || imports?.csv) && (
							<ImportTable
								key={`import-${pickerKey}-${inputKey}`}
								paste={imports.paste}
								csv={imports.csv}
								busy={busy}
								accept={(preview) =>
									void run(async (id) => {
										const next = await preview.open();
										if (operation.current !== id || session.read() !== state) {
											next.close();
											return;
										}
										replace(next);
									})
								}
							/>
						)}
						{mode === "open" && project && (
							<button
								className={`${primary} mt-4`}
								disabled={
									busy || (!!project.missingInput && input === undefined)
								}
								type="button"
								onClick={() =>
									void run(async (id) => {
										const next = await project.open(input);
										if (operation.current !== id || session.read() !== state) {
											next.close();
											return;
										}
										replace(next);
									})
								}
							>
								Open workflow
							</button>
						)}
					</>
				)}
				{busy && <p role="status">Opening…</p>}
				{error && (
					<p role="alert" className="mt-3 text-red-800">
						{error}
					</p>
				)}
				<button type="button" className="disclosure mt-3" onClick={cancel}>
					Cancel
				</button>
			</dialog>
		</div>
	);
}
