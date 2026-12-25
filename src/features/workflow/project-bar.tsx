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
import {
	FileSlot,
	focusMenu,
	type Unfinished,
	useUnfinished,
} from "@/features/shell/shell";
import { projectLimit } from "@/import-table";
import { ImportTable } from "./import-table";
import type { OpenProject } from "./open-project";
import { useStudio } from "./studio";
import { nothingFocused } from "./window-focus";

async function read(file: File, limit = projectLimit) {
	if (file.size > limit)
		throw new Error(
			limit === projectLimit
				? "Project file too large. Your project is unchanged."
				: "Choose a station input file up to 2 MB.",
		);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(
			await file.arrayBuffer(),
		);
	} catch (cause) {
		// What the browser says about this is not meant for the user.
		throw new Error(
			"Could not read this file. Choose a JSON file in UTF-8. Your project is unchanged.",
			{ cause },
		);
	}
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

function advice(work: Unfinished) {
	switch (work.kind) {
		case "running":
			return "A change is still running. Wait for it to finish.";
		case "field":
			return "Press Enter or Escape in the open field first.";
		case "edit":
			return `Finish or discard ${work.what} first.`;
	}
}
/** Name of a downloaded copy of what the browser holds. An exported project has the name
 * itself, and the user has to tell the two apart to open the right one. */
const storedName = (fileName: string) =>
	fileName.replace(/^[^.]*/, (name) => name + "-stored");
const offline =
	"Local storage is unavailable. Export your work before reloading. Once storage returns, your next edit is saved if the browser holds no other project.";
/** Saves the project in the browser, and offers to export or replace it. It shows nothing
 * for a project without files. */
export function ProjectBar({
	project,
	replace,
}: {
	project: OpenProject;
	/** Show another project in its place, and close this one. */
	replace: (next: StudioSession) => void;
}) {
	const { files } = project.session;
	return (
		files && (
			<Bar
				key={project.replaced}
				{...project}
				files={files}
				replace={replace}
			/>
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
	const unknown = stored.current === undefined;
	const [storageError, setStorageError] = useState(
		unknown && !replaced ? offline : "",
	);
	const menu = useContext(FileSlot);
	const work = useUnfinished();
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
	const [opened] = useState(revision);
	/** Set once another project takes the place of this one. This bar then saves nothing more. */
	const left = useRef(false);
	useLayoutEffect(() => {
		void confirmed;
		if (left.current) return;
		if (blocked || (!replaced && revision === opened)) return;
		const write = Symbol();
		unsavedWrite.current = write;
		// What could not be opened stays until the user agrees to replace it.
		if (recovery) return;
		// Serialize cooperating tabs. Never fall back to an unlocked overwrite.
		async function persist() {
			await navigator.locks.request(files.storageKey, () => {
				if (left.current || write !== unsavedWrite.current) return;
				const text = files.serialize();
				const { current, agreed } = stored;
				const expected = current === undefined ? (agreed ?? null) : current;
				if (localStorage.getItem(files.storageKey) !== expected) {
					setStorageError(
						current === undefined && agreed === undefined
							? "This browser already holds a saved project. Reload to open it. To keep your changes instead, export them and open that file, which replaces the saved project."
							: "Project changed in another tab. Export your copy before reloading.",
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
				setStorageError(
					stored.current === undefined
						? offline
						: "Local storage unavailable. Export a copy.",
				);
		});
	}, [confirmed, revision, opened, blocked, files, replaced, stored, recovery]);
	/** What the user has to finish first. An export only needs what is confirmed, but it waits
	 * for a change that runs, and for an open field. */
	const unfinished =
		work && !(mode === "save" && work.kind === "edit")
			? advice(work)
			: undefined;
	/** A change ran while the dialog was open. The dialog goes on by itself once it has
	 * finished, and has to say so to a user who cannot see it. */
	const [waited, setWaited] = useState(false);
	const running = work?.kind === "running";
	/** What the browser holds, if it could not be asked before. */
	const [found, setFound] = useState<string | null>();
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
	useLayoutEffect(() => {
		if (running && pickerKey && dialog.current?.open) setWaited(true);
	}, [running, pickerKey]);
	const cancelButton = useRef<HTMLButtonElement>(null);
	const wasBusy = useRef(false);
	useLayoutEffect(() => {
		// The control that was used is disabled meanwhile, so a browser takes its focus away.
		if (wasBusy.current && !busy && dialog.current?.open && nothingFocused())
			cancelButton.current?.focus();
		wasBusy.current = busy;
	}, [busy]);
	useEffect(
		() => () => {
			operation.current++;
		},
		[],
	);
	useLayoutEffect(() => {
		function warn(event: BeforeUnloadEvent) {
			if (unsavedWrite.current) {
				event.preventDefault();
				event.returnValue = true;
			}
		}
		window.addEventListener("beforeunload", warn);
		return () => {
			window.removeEventListener("beforeunload", warn);
		};
	}, []);

	function look() {
		if (stored.current !== undefined) return;
		try {
			return localStorage.getItem(files.storageKey);
		} catch {
			// A file can still be opened without saving it.
		}
	}
	/** The user agreed to what the dialog said. Only the project that comes in may use that, so
	 * a save of this one that still waits for the lock is given up first. */
	function accept(next: StudioSession) {
		left.current = true;
		unsavedWrite.current = null;
		stored.agreed = found;
		replace(next);
	}
	function show(action: "save" | "open" | "new") {
		setPickerKey((n) => n + 1);
		setFound(look());
		setMode(action);
		setProject(action === "open" ? recovery?.project : undefined);
		setInput(undefined);
		setInclude(false);
		setWaited(false);

		setError("");
		setBusy(false);
	}
	function cancel() {
		setWaited(false);
		setProject(undefined);
		setInput(undefined);
		setMode("open");
		operation.current++;
		dialog.current?.close();
		focusMenu(menu);
	}
	async function run(action: (id: number) => Promise<void>) {
		const id = ++operation.current;
		setWaited(false);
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
	/** Download the project on show, or the text that the browser holds. */
	function save(which: "project" | "stored") {
		try {
			const text =
				which === "stored"
					? (stored.current ?? found)
					: files.serialize({ includeData: include });
			if (typeof text !== "string")
				throw new Error("No local project to download.");
			const link = document.createElement("a");
			const url = URL.createObjectURL(
				new Blob([text], { type: "application/json" }),
			);
			link.href = url;
			link.download =
				which === "stored" ? storedName(files.fileName) : files.fileName;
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
		<>
			{storageError && (
				<p role="alert" className="px-5 py-2">
					{storageError}
				</p>
			)}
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
				{/* One element, because a screen reader hears a status change only in a
				region that was there before. */}
				{(unfinished || waited) && (
					<p role="status" className={unfinished ? undefined : "mb-4"}>
						{unfinished ?? "The change has finished. You can go on."}
					</p>
				)}
				{!unfinished && (
					<>
						{typeof found === "string" && (
							<p className="mb-4">
								This browser already holds a saved project. Reload to open it.{" "}
								{mode === "save"
									? "An export does not change it. To replace it, open the exported file."
									: "Replacing the project here overwrites it."}
							</p>
						)}
						{mode === "open" && (
							<fieldset key={pickerKey} disabled={busy} className="space-y-4">
								<p>
									Opening replaces the local workflow and clears its undo
									history. Export a copy first to keep it.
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
						{(recovery || typeof found === "string") && (
							<div className="my-4 space-y-2">
								<p>
									Keep a copy of the stored workflow before replacing it.
									Download it as stored
									{recovery?.project?.missingInput &&
										", without reconnecting data"}
									.
								</p>
								<button
									type="button"
									className="disclosure"
									disabled={busy}
									onClick={() => save("stored")}
								>
									Download stored workflow
								</button>
							</div>
						)}
						{mode === "save" && (!recovery || recovery.usable) && (
							<div className="my-4 space-y-3">
								{files.dataLabel && (
									<>
										{files.dataNote && (
											<p className="text-muted">{files.dataNote}</p>
										)}
										<label className="flex gap-2 rounded-lg border border-line p-3">
											<input
												type="checkbox"
												checked={include}
												disabled={busy}
												onChange={(e) => setInclude(e.currentTarget.checked)}
											/>
											Include data · {files.dataLabel}
										</label>
									</>
								)}
								<button
									type="button"
									disabled={busy}
									className={primary}
									onClick={() => save("project")}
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
											accept(next);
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
								example={files.pasteExample}
								busy={busy}
								accept={(preview) =>
									void run(async (id) => {
										const next = await preview.open();
										if (operation.current !== id || session.read() !== state) {
											next.close();
											return;
										}
										accept(next);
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
										accept(next);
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
				<button
					ref={cancelButton}
					type="button"
					className="disclosure mt-3"
					onClick={cancel}
				>
					Cancel
				</button>
			</dialog>
		</>
	);
}
