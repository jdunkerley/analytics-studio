import {
	createStudioSession,
	StructuredGraph,
	type StudioSession,
	structuredSession,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { FileSlot } from "@/features/shell/shell";
import { projectLimit } from "@/import-table";
import type { ProjectControls } from "./open-project";
import { nothingFocused } from "./window-focus";

/** A graph from a file that the user has not confirmed yet. */
interface Replacement {
	readonly next: StructuredGraph;
	readonly baseline?: string | null;
}
interface Restored {
	readonly graph: StructuredGraph;
	/** What the browser held. Undefined if it could not be asked. */
	readonly text?: string | null;
	readonly failed: boolean;
}
const storageKey = "studio.structured";
function restore(): Restored {
	const create = () =>
		StructuredGraph.create(
			crypto.getRandomValues(new Uint32Array(4)).join("-"),
		);
	let text: string | null | undefined;
	try {
		text = localStorage.getItem(storageKey);
		const graph = text === null ? create() : StructuredGraph.open(text);
		return { text, failed: false, graph };
	} catch {
		return { text, failed: true, graph: create() };
	}
}
// The controls below save and replace the graph itself. Slice 11 gives them `session.files`.
const restored = new WeakMap<StudioSession, Restored>();
function present(project: Restored) {
	const session = createStudioSession(structuredSession(project.graph));
	restored.set(session, project);
	return session;
}
/** Open the graph that this browser saved, or an empty one. */
export const openStructured = async () => present(restore());

const button = "disclosure disabled:opacity-50";
/** Saves a Structured graph in the browser, and offers to export or replace it. */
export function StructuredFiles({
	project: { session },
	replace,
	unsaved,
	onLoading,
}: ProjectControls) {
	const menuSlot = useContext(FileSlot);
	const project = restored.get(session);
	if (!project) throw Error("Expected a Structured project.");
	const { graph } = project;
	const [initial] = useState(project);
	const stored = useRef(initial.text);
	// A confirmed import can seed a recovery attempt, but only a successful
	// write establishes the saved baseline for subsequent imports.
	const recovery = useRef<string | null | undefined>(undefined);
	const latestWrite = useRef(0);
	const unwritten = useRef(false);
	useLayoutEffect(() => {
		function protect(event: BeforeUnloadEvent) {
			if (unwritten.current) {
				event.preventDefault();
				event.returnValue = true;
			}
		}
		window.addEventListener("beforeunload", protect);
		return () => window.removeEventListener("beforeunload", protect);
	}, []);
	const [warning, warn] = useState(
		initial.text === undefined
			? "Local storage is unavailable. Export your work before reloading. Once storage returns, open a project to resume saving."
			: initial.failed
				? "Could not restore the local graph. Changes are unsaved. Open a valid project and confirm replacement to resume saving."
				: "",
	);
	const saveChange = useEffectEvent(() => changed());
	useLayoutEffect(() => graph.subscribe(() => saveChange()), [graph]);
	const [replacement, offer] = useState<Replacement>();
	const [error, report] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);
	const cancelButton = useRef<HTMLButtonElement>(null);
	const file = useRef<HTMLInputElement>(null);
	const [loading, setLoading] = useState(false);
	function load(loading: boolean) {
		setLoading(loading);
		onLoading(loading);
	}
	useLayoutEffect(() => {
		// Another project covers this one.
		if (!menuSlot) {
			report("");
			offer(undefined);
			return;
		}
		if (replacement) {
			if (!dialog.current?.open) dialog.current?.showModal();
			cancelButton.current?.focus();
		} else if (dialog.current?.open) {
			dialog.current.close();
			// The file was chosen from a menu that has closed since.
			if (nothingFocused())
				menuSlot.closest("details")?.querySelector("summary")?.focus();
		}
	}, [menuSlot, replacement]);

	function changed(next = graph) {
		report("");
		unwritten.current = true;
		// Preserve unreadable data until the user confirms a replacement.
		if (initial.failed && next === initial.graph) return;
		const write = ++latestWrite.current;
		async function persist() {
			try {
				await navigator.locks.request(storageKey, () => {
					if (write !== latestWrite.current) return;
					const expected =
						stored.current === undefined ? recovery.current : stored.current;
					if (localStorage.getItem(storageKey) !== expected) throw Error();
					const text = next.save();
					localStorage.setItem(storageKey, text);
					stored.current = text;
					recovery.current = undefined;
					unwritten.current = false;
					warn("");
				});
			} catch {
				warn(
					"Graph not saved. Storage is unavailable or another tab changed the graph. Export your work before reloading.",
				);
			}
		}
		void persist();
	}
	function save() {
		const a = document.createElement("a");
		const url = URL.createObjectURL(
			new Blob([graph.save()], { type: "application/json" }),
		);
		a.href = url;
		a.download = "workflow.graph.json";
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	return (
		<>
			<input
				hidden
				ref={file}
				type="file"
				aria-label="Graph file"
				accept=".json"
				onChange={async (e) => {
					const selected = e.currentTarget.files?.[0];
					e.currentTarget.value = "";
					if (!selected) return;
					if (selected.size > projectLimit) {
						report("Project file too large. Your graph is unchanged.");
						return;
					}
					load(true);
					try {
						const next = StructuredGraph.open(await selected.text());
						// Snapshot recovered storage before confirmation, then compare under the lock.
						let baseline: string | null | undefined;
						if (stored.current === undefined) {
							try {
								baseline = localStorage.getItem(storageKey);
							} catch {
								// A file can still be opened without persistence.
								baseline = undefined;
							}
						}
						report("");
						offer({ next, baseline });
					} catch {
						report("Invalid graph file. Your graph is unchanged.");
					} finally {
						load(false);
					}
				}}
			/>
			{menuSlot &&
				createPortal(
					<>
						<button
							className={button}
							type="button"
							disabled={loading}
							onClick={() => {
								save();
							}}
						>
							Export project
						</button>
						<button
							className={button}
							type="button"
							disabled={loading || unsaved}
							onClick={() => {
								file.current?.click();
							}}
						>
							Open Project
						</button>
					</>,
					menuSlot,
				)}
			{warning && <p role="alert">{warning}</p>}
			{!replacement && error && <p role="alert">{error}</p>}
			<dialog
				ref={dialog}
				className="component-panel structured-dialog"
				aria-label="Graph actions"
				onCancel={() => offer(undefined)}
				onClose={(e) => {
					if (!e.currentTarget.open) offer(undefined);
				}}
			>
				<div className="grid gap-3">
					{replacement && (
						<>
							<h2>Replace structured graph?</h2>
							{typeof replacement.baseline === "string" && (
								<p>
									A saved graph was found in this browser. Replacing the graph
									will overwrite that saved copy too.
								</p>
							)}
							<p>
								Opening this file replaces the current graph and clears its undo
								history. Export first to keep a copy.
							</p>
							<button
								className={button}
								type="button"
								onClick={() => {
									const { next, baseline } = replacement;
									recovery.current = baseline;
									replace(present({ graph: next, failed: false }));
									changed(next);
									offer(undefined);
								}}
							>
								Replace graph
							</button>
						</>
					)}
					<button
						className={button}
						type="button"
						ref={cancelButton}
						onClick={() => offer(undefined)}
					>
						Cancel
					</button>
				</div>
			</dialog>
		</>
	);
}
