import type {
	EvaluationState,
	GraphNode,
	PortRef,
	Preview,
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
import { Calls, useCalls } from "./calls";
import { CardForm } from "./card-form";
import { Graph, streamLayout } from "./graph";
import { type CanvasEditor, callAdapter, request, submit } from "./graph-edit";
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
	status?: EvaluationState["status"];
	pendingStepId?: string;
	selected?: string;
	onInspect?: (id?: string) => void;
	onSelect?: (id: string) => void;
	tools?: ReactNode;
	inspector?: ReactNode;
	addTrigger: RefObject<HTMLButtonElement | null>;
	onCalls?: (state: "idle" | "draft" | "pending") => void;
	onForm?: (form: HTMLFormElement | null) => void;
	onHistoryPending?: (pending: boolean) => void;
};
export function WorkflowCanvas({
	nodes: confirmed,
	session,
	status = "applied",
	pendingStepId,
	selected,
	onInspect,
	onSelect,
	tools,
	inspector,
	addTrigger,
	onCalls,
	onForm,
	onHistoryPending,
}: Props) {
	const editSlot = useContext(EditSlot);
	const structured = useContext(StructuredExample);
	const filtered = useContext(EditableExample);
	const [form, register] = useState<HTMLFormElement | null>(null);
	const canvas = useRef<HTMLElement>(null);
	const remote = useContext(AsyncComponents);
	const adapter = callAdapter(session, remote);
	const { history, locked, local, immediate } = adapter;
	const [active, activate] = useState<string>();
	const [error, report] = useState("");
	const deleting = useRef(false);
	const editable =
		session && adapter.writer && !form && !locked && status === "applied";
	function canRemove(id: string) {
		return (
			!calls.blocked &&
			(!calls.editingCondition || calls.editingCondition === id) &&
			(editable || calls.drafts.some((c) => c.id === id && !c.existing))
		);
	}
	async function remove(id: string) {
		if (!canRemove(id)) return;
		const draft = calls.drafts.find((c) => c.id === id && !c.existing);
		if (draft) {
			calls.discard(draft);
			return;
		}
		if (!editable || !history || deleting.current) return;
		deleting.current = true;
		report("");
		try {
			const graph = history.readGraph();
			if (!graph) throw Error("Workflow changed. Try again.");
			await submit(history, request(graph, { kind: "delete", nodeIds: [id] }));
			adapter.changed?.();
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

	const disconnected = useContext(Disconnected);
	const [added, focusAdded] = useState<string>();
	const [moving, move] = useState(false);
	const calls = useCalls(
		confirmed,
		adapter,
		!!locked || !!form || moving || disconnected || status !== "applied",
		focusAdded,
	);
	const nodes = calls.nodes;
	const callStatus = calls.pending
		? "pending"
		: calls.drafts.length || calls.inlineEdits || calls.editingCondition
			? "draft"
			: "idle";
	useLayoutEffect(() => {
		onCalls?.(callStatus);
	}, [callStatus, onCalls]);
	useLayoutEffect(() => () => onCalls?.("idle"), [onCalls]);
	const positions = streamLayout(nodes);
	const sourceSteps = nodes.flatMap((node) =>
		node.source ? [node.source] : [],
	);

	const stale =
		disconnected ||
		(!!remote && status === "draft") ||
		status === "invalid" ||
		status === "pending";
	const count = nodes.length;
	const lastAppliedCount = useRef(count);
	const wasAdding = useRef(false);
	const adding =
		calls.pending &&
		calls.drafts.some((c) => c.id === calls.pendingId && !c.existing);
	useLayoutEffect(() => {
		if (calls.pending) {
			wasAdding.current = adding;
			return;
		}
		if (status !== "applied") return;
		const finished = wasAdding.current;
		wasAdding.current = false;
		const previous = lastAppliedCount.current;
		lastAppliedCount.current = count;
		if (
			(!count || !previous || (local && finished)) &&
			document.activeElement === document.body
		)
			addTrigger.current?.focus();
	}, [status, count, addTrigger, calls.pending, adding, local]);
	useLayoutEffect(() => {
		onForm?.(form);
		return () => onForm?.(null);
	}, [form, onForm]);
	useLayoutEffect(() => {
		if (!added) return;
		focusAdded(undefined);
		if (local && !addTrigger.current?.disabled) return;
		// Move focus in the commit that renders the new card. A later frame
		// could interrupt the user's next keyboard activation.
		canvas.current
			?.querySelector<HTMLElement>('[data-node="' + CSS.escape(added) + '"]')
			?.focus();
	}, [added, local, addTrigger]);
	const remoteLocked =
		!!remote && (moving || status !== "applied" || disconnected);
	const source = session
		? (!count || !local || local.operations) && session
		: remote?.writer && remote.graph.capabilities.createSource && remote;

	const add = source && (
		<AddStep
			trigger={addTrigger}
			session={source}
			disabled={
				locked ||
				(calls.pending && !immediate) ||
				remoteLocked ||
				status !== "applied" ||
				(!local && !!form) ||
				!!calls.editingCondition
			}
		/>
	);
	const actions = history ?? remote?.history;
	const commands =
		actions &&
		(["undo", "redo"] as const).map((action) => (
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
					!!calls.editingCondition ||
					calls.pending ||
					!(action === "undo"
						? calls.drafts.length || actions.canUndo
						: calls.removed.length || actions.canRedo)
				}
				onClick={() => {
					if (action === "undo" ? calls.undo() : calls.restore()) return;
					if (remote?.history) {
						move(true);
						onHistoryPending?.(true);
						report("");
						void remote.history[action]()
							.catch((error) => {
								calls.cancelRedo();
								report(
									error instanceof Error
										? error.message
										: "History failed. Reopen the project.",
								);
							})
							.finally(() => {
								move(false);
								onHistoryPending?.(false);
							});
						return;
					}
					history?.[action]();
					adapter.changed?.();
				}}
			>
				{action === "undo" ? "Undo" : "Redo"}
			</button>
		));
	return (
		<Calls.Provider value={calls}>
			<CardForm.Provider
				value={{
					open:
						!!form || remoteLocked || calls.pending || !!calls.editingCondition,
					register,
				}}
			>
				{editSlot
					? (remote?.history || (session && (local ? filtered : structured))) &&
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
								!canRemove(active) ||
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
								if (
									editable ||
									calls.drafts.some((c) => c.id === node.dataset.node)
								)
									activate(node.dataset.node);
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
											active === node.id && canRemove(node.id)
												? () => void remove(node.id)
												: undefined
										}
										session={
											status === "applied" || pendingStepId === node.id
												? local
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
		</Calls.Provider>
	);
}
