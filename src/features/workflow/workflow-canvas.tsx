import {
	canEdit,
	type EvaluationState,
	editProblem,
	type GraphNode,
	type PortRef,
	type Preview,
	type Step,
	type StudioSession,
	type WorkflowSession,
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
import { EditSlot } from "@/features/shell/shell";
import { AddStep, AsyncComponents, Disconnected } from "./add-step";
import { Calls, useCalls } from "./calls";
import { CardForm } from "./card-form";
import { Graph, streamLayout } from "./graph";
import { type CanvasEditor, callAdapter, request } from "./graph-edit";
import { StepView } from "./step-view";
import { useStudio } from "./studio";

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
	session: StudioSession;
	/** What pickers, wires and menus still use beside the session, until slices 7 and 8 of
	 * docs/superpowers/specs/2026-12-23-studio-session-design.md. */
	legacy?: WorkflowSession | CanvasEditor;
	/** False while another project covers this one. */
	active?: boolean;
	/** How Code differs from the document. The session reports everything else. */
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
};
export function WorkflowCanvas({
	nodes: confirmed,
	session,
	legacy,
	active: shown = true,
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
}: Props) {
	const state = useStudio(session);
	const { capabilities, history } = state;
	const accepts = canEdit(state) && status === "applied";
	const lost = state.connection === "lost";
	const editSlot = useContext(EditSlot);
	const [form, register] = useState<HTMLFormElement | null>(null);
	const canvas = useRef<HTMLElement>(null);
	const remote = useContext(AsyncComponents);
	const { local, locked = false } = callAdapter(legacy);
	const [active, activate] = useState<string>();
	const [error, report] = useState("");
	const deleting = useRef(false);
	const editable = capabilities.delete === true && accepts && !form && !locked;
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
		if (!editable || deleting.current) return;
		deleting.current = true;
		report("");
		const result = await session.commit(
			request(session.read().graph, { kind: "delete", nodeIds: [id] }),
		);
		deleting.current = false;
		const problem = editProblem(result);
		if (problem) return report(problem);
		activate(undefined);
		requestAnimationFrame(() => {
			if (document.activeElement === document.body) addTrigger.current?.focus();
		});
	}

	const [added, focusAdded] = useState<string>();
	const calls = useCalls(
		confirmed,
		session,
		locked || !!form || status !== "applied",
		focusAdded,
		locked || status !== "applied",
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
		lost ||
		!!state.pending ||
		(!!remote && status === "draft") ||
		status === "invalid" ||
		status === "pending";
	const count = nodes.length;
	const lastAppliedCount = useRef(count);
	const wasAdding = useRef(false);
	// The name of the card that a running call creates. A backend that applies it at once
	// never shows such a call.
	const adding = calls.drafts.find(
		(c) => c.id === calls.pendingId && !c.existing,
	)?.name;
	useLayoutEffect(() => {
		if (calls.pending) {
			wasAdding.current = adding !== undefined;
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
	// A session shows the new graph just before the call that made it ends. React can draw
	// the two together or apart.
	const { graph } = state;
	const { created, pendingId } = calls;
	const drawn = useRef({ graph, created });
	useLayoutEffect(() => {
		const before = drawn.current;
		drawn.current = { graph, created };
		const has = ({ nodes }: typeof graph, id?: string) =>
			nodes.some((n) => n.id === id);
		const creating = pendingId !== undefined && !has(before.graph, pendingId);
		const added = graph.nodes.filter((n) => !has(before.graph, n.id));
		const card =
			added.find((n) => created.has(n.id) || n.name === adding) ?? added[0];
		// Redo also brings cards back, which leaves the focus alone.
		const ended = created !== before.created && created.has(card?.id ?? "");
		// Bike keeps the focus on Add source until row 1 of the spec's table holds.
		if (card && !local && (creating || ended)) focusAdded(card.id);
	}, [graph, created, pendingId, adding, local]);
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
	const source = legacy ?? (capabilities.createSource && remote);
	const add = source && (
		<AddStep
			trigger={addTrigger}
			session={source}
			disabled={
				locked || !accepts || (!local && !!form) || !!calls.editingCondition
			}
		/>
	);
	async function step(action: "undo" | "redo") {
		report("");
		const problem = editProblem(await session[action]());
		if (problem) report(problem);
	}
	const commands =
		capabilities.history &&
		shown &&
		(["undo", "redo"] as const).map((action) => (
			<button
				key={action}
				data-history={action}
				className="disclosure disabled:opacity-50"
				type="button"
				disabled={
					locked ||
					!!form ||
					!accepts ||
					!!calls.editingCondition ||
					calls.pending ||
					!(action === "undo" ? history.canUndo : history.canRedo)
				}
				onClick={() => void step(action)}
			>
				{action === "undo" ? "Undo" : "Redo"}
			</button>
		));
	return (
		<Disconnected.Provider value={lost}>
			<Calls.Provider value={calls}>
				<CardForm.Provider
					value={{
						open:
							locked ||
							!!form ||
							!accepts ||
							calls.pending ||
							!!calls.editingCondition,
						register,
					}}
				>
					{editSlot ? createPortal(commands, editSlot) : commands}
					{tools && <div className="history-tools">{tools}</div>}
					<div className="flex min-h-0 flex-1 gap-3">
						<section
							ref={canvas}
							aria-label="Workflow"
							inert={locked}
							aria-busy={status === "pending" || !!state.pending}
							data-stale={stale}
							className={
								"canvas min-h-0 flex-1 overflow-auto " +
								(capabilities.code === "read" ? "read-only" : "")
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
							{source && !count ? (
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
											session={session}
											legacy={legacy}
											focusAdded={focusAdded}
											position={positions.get(node.id)}
											stale={stale}
											selected={(active ?? selected) === node.id}
											remove={
												active === node.id && canRemove(node.id)
													? () => void remove(node.id)
													: undefined
											}
											engine={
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
		</Disconnected.Provider>
	);
}
