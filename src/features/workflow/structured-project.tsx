import {
	type GraphNode,
	StructuredGraph,
	structuredSession,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { FileSlot, LeaveGuard } from "@/features/shell/shell";
import { projectLimit } from "@/import-table";
import { useOpenSession } from "./studio";
import { nothingFocused } from "./window-focus";
import { WorkflowCanvas } from "./workflow-canvas";

/** A graph from a file that the user has not confirmed yet. */
interface Replacement {
	readonly next: StructuredGraph;
	readonly baseline?: string | null;
}
const storageKey = "studio.structured";
function restore() {
	let text: string | null | undefined;
	try {
		text = localStorage.getItem(storageKey);
		return {
			text,
			failed: false,
			editor:
				text === null
					? StructuredGraph.create(
							crypto.getRandomValues(new Uint32Array(4)).join("-"),
						)
					: StructuredGraph.open(text),
		};
	} catch {
		return {
			text,
			failed: true,
			editor: StructuredGraph.create(
				crypto.getRandomValues(new Uint32Array(4)).join("-"),
			),
		};
	}
}
const button = "disclosure disabled:opacity-50";
function label(node: GraphNode) {
	if (node.inputs.some((p) => p.id === "right")) return "Join";
	if (node.inputs.some((p) => p.id === "minimum")) return "Filter";
	return node.outputs[0]?.type === "number" ? "Number" : "Table";
}
function inlineArgument(node: GraphNode, id: string) {
	return node.parameters?.arguments.some((a) => a.label === id);
}
export function StructuredProject({ active }: { active: boolean }) {
	const menuSlot = useContext(FileSlot);

	const [initial] = useState(restore);
	const stored = useRef(initial.text);
	// A confirmed import can seed a recovery attempt, but only a successful
	// write establishes the saved baseline for subsequent imports.
	const recovery = useRef<string | null | undefined>(undefined);
	const latestWrite = useRef(0);
	const unsaved = useRef(false);
	const [callStatus, onCalls] = useState<"idle" | "draft" | "pending">("idle");
	const guard = useContext(LeaveGuard);
	useLayoutEffect(() => {
		if (!active || !guard || callStatus === "idle") return;
		guard.current = () =>
			callStatus !== "pending" &&
			window.confirm("Discard the unsaved card edit and switch projects?");
		return () => {
			guard.current = null;
		};
	}, [active, guard, callStatus]);
	const [cardForm, register] = useState<HTMLFormElement | null>(null);
	useLayoutEffect(() => {
		function protect(event: BeforeUnloadEvent) {
			if (unsaved.current || cardForm || callStatus !== "idle") {
				event.preventDefault();
				event.returnValue = true;
			}
		}
		window.addEventListener("beforeunload", protect);
		return () => window.removeEventListener("beforeunload", protect);
	}, [cardForm, callStatus]);
	const [warning, warn] = useState(
		initial.text === undefined
			? "Local storage is unavailable. Export your work before reloading. Once storage returns, open a project to resume saving."
			: initial.failed
				? "Could not restore the local graph. Changes are unsaved. Open a valid project and confirm replacement to resume saving."
				: "",
	);
	const [editor, replace] = useState(initial.editor);

	const trigger = useRef<HTMLButtonElement>(null);
	const graph = useSyncExternalStore(editor.subscribe, editor.readGraph);
	// Undo history belongs to the graph. Calls that were left incomplete do not outlive a
	// switch to another project, because the user was asked about them.
	const session = useOpenSession(
		active ? editor : undefined,
		structuredSession,
	);
	const saveChange = useEffectEvent(() => changed());
	useLayoutEffect(() => editor.subscribe(() => saveChange()), [editor]);
	const [replacement, offer] = useState<Replacement>();
	const [error, report] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);

	const cancelButton = useRef<HTMLButtonElement>(null);
	const file = useRef<HTMLInputElement>(null);
	const [loading, load] = useState(false);
	useLayoutEffect(() => {
		if (!active) {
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
			if (nothingFocused()) trigger.current?.focus();
		}
	}, [active, replacement]);

	if (!active) return null;
	const { nodes } = graph;
	const projectNode = (n: GraphNode) => ({
		id: n.id,
		name: n.name,
		bindings: n.inputs.flatMap((p) =>
			p.binding.kind === "connection"
				? [
						{
							argument: p.id,
							kind:
								p.role === "parameter"
									? ("scalar" as const)
									: ("table" as const),
							stepId: p.binding.source.nodeId,
						},
					]
				: [],
		),
	});

	function changed(next = editor) {
		report("");
		unsaved.current = true;
		// Preserve unreadable data until the user confirms a replacement.
		if (initial.failed && next === initial.editor) return;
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
					unsaved.current = false;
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
			new Blob([editor.save()], { type: "application/json" }),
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
							disabled={loading || !!cardForm || callStatus !== "idle"}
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
			{session && (
				<WorkflowCanvas
					session={session}
					locked={loading}
					addTrigger={trigger}
					onForm={register}
					onCalls={onCalls}
					nodes={nodes.map((node) => ({
						...projectNode(node),
						kind: node.outputs[0]?.type === "table" ? "table" : "scalar",
						label: label(node),
						inputs: node.inputs.filter(
							(p) =>
								!(
									p.required &&
									p.binding.kind === "literal" &&
									inlineArgument(node, p.id)
								),
						),
					}))}
				/>
			)}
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
									replace(next);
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
