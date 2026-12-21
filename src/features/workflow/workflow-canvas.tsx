import type {
	GraphNode,
	PortRef,
	Preview,
	SessionState,
	Step,
	WorkflowSession,
} from "@analytics-studio/sdk";
import {
	type ReactNode,
	type RefObject,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import {
	EditableExample,
	EditSlot,
	StructuredExample,
} from "@/features/shell/shell";
import { AddStep, AsyncComponents, Disconnected } from "./add-step";
import { CardForm } from "./card-form";
import { Graph, streamLayout } from "./graph";
import { type CanvasEditor, request, submit } from "./graph-edit";
import { StepView } from "./step-view";

export type CanvasNode = Pick<Step, "id" | "name" | "bindings"> & {
	source?: Step;
	preview?: Preview;
	inputs?: GraphNode["inputs"];
	kind: "table" | "scalar";
	label?: string;
	onActions?: () => void;
	onInput?: (target: PortRef) => void;
	onInsert?: (target: PortRef) => void;
};
type Props = {
	nodes: readonly CanvasNode[];
	session?: WorkflowSession | CanvasEditor;
	status?: SessionState["status"];
	pendingStepId?: string;
	selected?: string;
	onInspect?: (id?: string) => void;
	onSelect?: (id: string) => void;
	tools?: ReactNode;
	inspector?: ReactNode;
	addTrigger: RefObject<HTMLButtonElement | null>;
	onForm?: (form: HTMLFormElement | null) => void;
	onHistoryPending?: (pending: boolean) => void;
};
export function WorkflowCanvas({
	nodes,
	session,
	status = "applied",
	pendingStepId,
	selected,
	onInspect,
	onSelect,
	tools,
	inspector,
	addTrigger,
	onForm,
	onHistoryPending,
}: Props) {
	const editSlot = useContext(EditSlot);
	const structured = useContext(StructuredExample);
	const filtered = useContext(EditableExample);
	const [form, register] = useState<HTMLFormElement | null>(null);
	const canvas = useRef<HTMLElement>(null);
	const history = session && ("editor" in session ? session.editor : session);
	const locked = !!session && "editor" in session && session.locked;
	const [active, activate] = useState<string>();
	const [error, report] = useState("");
	const deleting = useRef(false);
	const editable =
		session &&
		("editor" in session || session.graphControls) &&
		!form &&
		!locked &&
		status === "applied";
	async function remove(id: string) {
		if (!editable || !history || deleting.current) return;
		deleting.current = true;
		report("");
		try {
			const graph = history.readGraph();
			if (!graph) throw Error("Workflow changed. Try again.");
			await submit(history, request(graph, { kind: "delete", nodeIds: [id] }));
			if (session && "editor" in session) session.changed();
			activate(undefined);
			requestAnimationFrame(() => {
				if (document.activeElement === document.body)
					addTrigger.current?.focus();
			});
		} catch (e) {
			report(e instanceof Error ? e.message : "Could not delete node.");
		} finally {
			deleting.current = false;
		}
	}
	const positions = streamLayout(nodes);
	const sourceSteps = nodes.flatMap((node) =>
		node.source ? [node.source] : [],
	);
	const disconnected = useContext(Disconnected);
	const remote = useContext(AsyncComponents);
	const stale =
		disconnected ||
		(!!remote && status === "draft") ||
		status === "invalid" ||
		status === "pending";
	const count = nodes.length;
	const lastAppliedCount = useRef(count);
	useLayoutEffect(() => {
		if (status !== "applied") return;
		const previous = lastAppliedCount.current;
		lastAppliedCount.current = count;
		if ((!count || !previous) && document.activeElement === document.body)
			addTrigger.current?.focus();
	}, [status, count, addTrigger]);
	useLayoutEffect(() => {
		onForm?.(form);
		return () => onForm?.(null);
	}, [form, onForm]);
	const [added, focusAdded] = useState<string>();
	useLayoutEffect(() => {
		if (!added) return;
		focusAdded(undefined);
		if (session && "read" in session && !addTrigger.current?.disabled) return;
		// Move focus in the commit that renders the new card. A later frame
		// could interrupt the user's next keyboard activation.
		canvas.current
			?.querySelector<HTMLElement>('[data-node="' + CSS.escape(added) + '"]')
			?.focus();
	}, [added, session, addTrigger]);
	const [moving, move] = useState(false);
	const remoteLocked =
		!!remote && (moving || status !== "applied" || disconnected);
	const source = session
		? (!count || "editor" in session || session.operations) && session
		: remote?.writer && remote.graph.capabilities.createSource && remote;
	const add = source && (
		<AddStep
			trigger={addTrigger}
			focusAdded={focusAdded}
			session={source}
			disabled={
				locked ||
				remoteLocked ||
				status !== "applied" ||
				(!("read" in source) && !!form)
			}
		/>
	);
	const actions = history ?? remote?.history;
	const commands = actions && (
		<>
			{(["undo", "redo"] as const).map((action) => (
				<button
					key={action}
					data-history={action}
					className="disclosure disabled:opacity-50"
					type="button"
					disabled={
						locked ||
						!!form ||
						remoteLocked ||
						disconnected ||
						!(action === "undo" ? actions.canUndo : actions.canRedo)
					}
					onClick={() => {
						if (remote?.history) {
							move(true);
							onHistoryPending?.(true);
							report("");
							void remote.history[action]()
								.catch((error) =>
									report(
										error instanceof Error
											? error.message
											: "History failed. Reopen the project.",
									),
								)
								.finally(() => {
									move(false);
									onHistoryPending?.(false);
								});
							return;
						}
						history?.[action]();
						if (session && "editor" in session) session.changed();
					}}
				>
					{action === "undo" ? "Undo" : "Redo"}
				</button>
			))}
		</>
	);
	return (
		<CardForm.Provider value={{ open: !!form || remoteLocked, register }}>
			{editSlot
				? (remote?.history ||
						(session && ("editor" in session ? structured : filtered))) &&
					createPortal(commands, editSlot)
				: commands}
			{tools && <div className="history-tools">{tools}</div>}
			<div className="flex min-h-0 flex-1 gap-3">
				<section
					ref={canvas}
					aria-label="Workflow"
					inert={locked}
					aria-busy={status === "pending"}
					data-stale={stale}
					className={
						"canvas min-h-0 flex-1 overflow-auto " +
						(session ? "" : "read-only")
					}
					onKeyDown={(e) => {
						if (
							!active ||
							!editable ||
							e.key !== "Delete" ||
							e.repeat ||
							e.defaultPrevented ||
							e.ctrlKey ||
							e.altKey ||
							e.metaKey ||
							e.shiftKey ||
							!(e.target instanceof HTMLElement) ||
							!e.currentTarget.contains(e.target) ||
							e.target.closest(
								"input,textarea,select,dialog,[contenteditable],form",
							) ||
							e.target.closest<HTMLElement>("[data-node]")?.dataset.node !==
								active
						)
							return;
						e.preventDefault();
						void remove(active);
					}}
					onPointerDownCapture={(e) => {
						if (
							e.target instanceof Element &&
							!e.target.closest("[data-node],dialog")
						)
							activate(undefined);
					}}
					onBlurCapture={(e) => {
						if (
							e.relatedTarget instanceof Element &&
							!e.currentTarget.contains(e.relatedTarget)
						)
							activate(undefined);
					}}
					onFocusCapture={(e) => {
						const node = e.target.closest<HTMLElement>("[data-node]");
						if (node) {
							if (editable) activate(node.dataset.node);
							onInspect?.(node.dataset.node);
						} else if (!e.target.closest("dialog")) activate(undefined);
					}}
				>
					{error && <p role="alert">{error}</p>}
					{(session || source) && !count ? (
						<div className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center shadow-sm">
							<h2 className="text-lg font-semibold">Start a workflow</h2>
							<p className="my-3 text-sm text-muted">
								Choose a table or number, then add steps to work with it.
							</p>
							{add}
						</div>
					) : (
						<Graph steps={nodes} addSource={add}>
							{nodes.map((node) => (
								<StepView
									key={node.id}
									node={node}
									nodes={nodes}
									steps={sourceSteps}
									appendSession={session}
									focusAdded={focusAdded}
									position={positions.get(node.id)}
									stale={stale}
									selected={(active ?? selected) === node.id}
									remove={
										editable && active === node.id
											? () => void remove(node.id)
											: undefined
									}
									session={
										session &&
										"read" in session &&
										(status === "applied" || pendingStepId === node.id)
											? session
											: undefined
									}
									select={
										node.source?.range && status === "applied" && onSelect
											? () => onSelect(node.id)
											: undefined
									}
								/>
							))}
						</Graph>
					)}
				</section>
				{inspector}
			</div>
		</CardForm.Provider>
	);
}
