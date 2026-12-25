import {
	canEdit,
	editProblem,
	type GraphCommand,
	type GraphNode,
	type GraphSnapshot,
	type Preview,
	type Step,
	type StudioSession,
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
import { AddStep, ComponentPicker, type PickerHandle } from "./add-step";
import { Calls, useCalls } from "./calls";
import { CardForm } from "./card-form";
import { Graph, streamLayout } from "./graph";
import { type CardEdits, readOnly, request } from "./graph-edit";
import { InputMenu, type InputMenuHandle } from "./input-menu";
import { ProblemAlert, useProblem } from "./problem";
import { StepView } from "./step-view";
import { useStudio } from "./studio";
import { nothingFocused } from "./window-focus";

export type CanvasNode = Pick<Step, "id" | "name" | "bindings"> & {
	source?: Step;
	/** The confirmed result, which can be stale. */
	preview?: Preview;
	/** Why there is no result, if the step ran and failed. */
	diagnostic?: string;
	inputs?: GraphNode["inputs"];
	kind: "table" | "scalar";
	label?: string;
};
type Props = {
	nodes: readonly CanvasNode[];
	session: StudioSession;
	/** A file loads. Structured has this until slice 11 of
	 * docs/superpowers/specs/2026-12-23-studio-session-design.md. */
	locked?: boolean;
	selected?: string;
	onInspect?: (id?: string) => void;
	onSelect?: (id: string) => void;
	tools?: ReactNode;
	inspector?: ReactNode;
	addTrigger: RefObject<HTMLButtonElement | null>;
	onCalls?: (state: "idle" | "draft" | "pending") => void;
	onForm?: (form: HTMLFormElement | null) => void;
};
const cardIn = (canvas: HTMLElement | null, id = "") =>
	canvas?.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`);
export function WorkflowCanvas({
	nodes: confirmed,
	session,
	locked = false,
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
	const accepts = canEdit(state);
	const editSlot = useContext(EditSlot);
	const [form, register] = useState<HTMLFormElement | null>(null);
	const canvas = useRef<HTMLElement>(null);
	const [active, activate] = useState<string>();
	const [problem, report] = useProblem();
	const { position } = history;
	// Any edit that lands is newer than a refusal that is still on show. A refused one can
	// move the revision, but never the position.
	useLayoutEffect(() => {
		void position;
		report();
	}, [position, report]);
	const acting = useRef(false);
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
		if (!editable || acting.current) return;
		const { graph } = session.read();
		const command = { kind: "delete", nodeIds: [id] } as const;
		const done = await act(
			command,
			graph,
			() => false,
			cardIn(canvas.current, id),
		);
		if (done) activate(undefined);
	}
	async function commit(command: GraphCommand, graph: GraphSnapshot) {
		if (acting.current) return "An edit is in progress.";
		acting.current = true;
		// It counts as a running call, so the project and its Code wait for the outcome.
		calls.setCommitting(true);
		try {
			const result = await session.commit(request(graph, command));
			// The menus offer nothing that is known to change nothing.
			if (result.status === "unchanged") return "This changes nothing.";
			return editProblem(result);
		} catch (reason) {
			// A session answers for every edit. This is a fault, which must not lock the menu.
			const text = reason instanceof Error && reason.message.trim();
			return text || "Edit failed.";
		} finally {
			acting.current = false;
			calls.setCommitting(false);
		}
	}
	async function act(
		command: GraphCommand,
		graph: GraphSnapshot,
		tell: (reason: string) => boolean,
		from?: HTMLElement | null,
	) {
		report();
		const id = from?.closest<HTMLElement>("[data-node]")?.dataset.node;
		const refused = await commit(command, graph);
		if (refused && tell(refused)) return false;
		if (refused) report(refused);
		// The control that was used can have gone with its card, or was disabled meanwhile.
		requestAnimationFrame(() => {
			if (!nothingFocused()) return;
			const there = from?.isConnected && !from.matches(":disabled");
			const next = refused
				? cardIn(canvas.current, id)
				: there
					? from
					: addTrigger.current;
			next?.focus();
		});
		return !refused;
	}
	const picker = useRef<PickerHandle>(null);
	const inputs = useRef<InputMenuHandle>(null);
	const edits: CardEdits = {
		act,
		insert: (target, from) => picker.current?.(from, target),
		input: (target, from) => inputs.current?.(target, from),
	};

	const [added, focusAdded] = useState<string>();
	const calls = useCalls(
		confirmed,
		session,
		locked || !!form,
		focusAdded,
		!!form,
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

	// Whatever blocks edits is about to replace what is shown, or keeps it from being replaced.
	const stale = !accepts;
	const count = nodes.length;
	const lastAppliedCount = useRef(count);
	// The name of the card that a running call creates. A backend that applies it at once
	// never shows such a call.
	const adding = calls.drafts.find(
		(c) => c.id === calls.pendingId && !c.existing,
	)?.name;
	useLayoutEffect(() => {
		if (calls.pending) return;
		const previous = lastAppliedCount.current;
		lastAppliedCount.current = count;
		if ((!count || !previous) && nothingFocused()) addTrigger.current?.focus();
	}, [count, addTrigger, calls.pending]);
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
		if (card && (creating || ended)) focusAdded(card.id);
	}, [graph, created, pendingId, adding]);
	useLayoutEffect(() => {
		if (!added) return;
		focusAdded(undefined);
		// Move focus in the commit that renders the new card. A later frame
		// could interrupt the user's next keyboard activation.
		cardIn(canvas.current, added)?.focus();
	}, [added]);
	const paused = locked || !accepts || !!form || !!calls.editingCondition;
	const add = capabilities.createSource && (
		<AddStep trigger={addTrigger} session={session} disabled={paused} />
	);
	async function step(action: "undo" | "redo") {
		report();
		report(editProblem(await session[action]()));
	}
	const commands = capabilities.history
		? (["undo", "redo"] as const).map((action) => (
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
			))
		: readOnly(capabilities) && (
				<span className="text-muted text-sm">Read-only workflow</span>
			);
	return (
		<Calls.Provider value={calls}>
			<CardForm.Provider
				value={{
					open:
						locked ||
						!!form ||
						!accepts ||
						calls.pending ||
						!!calls.editingCondition,
					adding: !paused && !calls.pending,
					reason:
						!accepts || locked
							? undefined
							: form
								? "Press Enter or Escape in the open field first."
								: calls.editingCondition &&
									"Apply or cancel the open condition first.",
					register,
				}}
			>
				{editSlot === undefined
					? commands
					: editSlot && createPortal(commands, editSlot)}
				{tools && <div className="history-tools">{tools}</div>}
				<div className="flex min-h-0 flex-1 gap-3">
					<section
						ref={canvas}
						aria-label="Workflow"
						inert={locked}
						aria-busy={!!state.pending || state.draft?.status === "pending"}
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
						<ProblemAlert problem={problem} />
						{add && !count ? (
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
										edits={edits}
										position={positions.get(node.id)}
										stale={stale}
										selected={(active ?? selected) === node.id}
										remove={
											active === node.id && canRemove(node.id)
												? () => void remove(node.id)
												: undefined
										}
										select={
											// A draft has moved on from the ranges of the document.
											node.source?.range && !state.draft && onSelect
												? () => onSelect(node.id)
												: undefined
										}
									/>
								))}
							</Graph>
						)}
					</section>
					<ComponentPicker
						ref={picker}
						session={session}
						act={act}
						inserted={(before) => {
							const known = new Set(before.nodes.map((n) => n.id));
							const { nodes } = session.read().graph;
							focusAdded(nodes.find((n) => !known.has(n.id))?.id);
						}}
					/>
					<InputMenu ref={inputs} session={session} edits={edits} />
					{inspector}
				</div>
			</CardForm.Provider>
		</Calls.Provider>
	);
}
