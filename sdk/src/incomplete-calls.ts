import {
	argumentTargets,
	bindArgument,
	feedPort,
	refreshFeed,
	startCall,
} from "./arguments";
import { type CallChoice, type CallDraft, CallSession } from "./calls";
import type { ComponentDescriptor, TargetChoice } from "./discovery";
import { type ArgumentFile, editProblem, selectedFile } from "./edits";
import type { GraphSnapshot, PortRef } from "./graph";
import {
	type CallActions,
	type CallState,
	canEdit,
	type SessionCore,
	type SessionState,
} from "./studio-session";
import { notifySubscribers } from "./subscribers";

// Browsers and Node both have these. The SDK depends on the types of neither.
declare function setTimeout(run: () => void, delay: number): unknown;
declare function clearTimeout(timer: unknown): void;
declare const crypto: { randomUUID(): string };

/** The part of a session that incomplete calls use. */
export type CallBackend = Pick<
	SessionCore,
	"subscribe" | "discover" | "commit"
> & {
	read(): Pick<SessionState, "graph" | "pending" | "draft" | "connection"> & {
		readonly history: Pick<SessionState["history"], "position">;
	};
};

const operationId = ({ op }: CallDraft) => op.component?.key ?? op.id;

const choice = (
	component: ComponentDescriptor,
	producer: PortRef | undefined,
): CallChoice => ({
	...component,
	id: component.key,
	producer,
	component,
});
/** The output of a call, unless its node or the output itself has gone. Asking a backend
 * about one that is not there can end the session. */
function currentOutput(graph: GraphSnapshot, producer: PortRef) {
	const node = graph.nodes.find((n) => n.id === producer.nodeId);
	if (!node?.outputs.some((p) => p.id === producer.portId))
		throw Error("Output unavailable.");
	return producer;
}

/** Present every confirmed node with arguments as a card. */
function confirmedCards(graph: GraphSnapshot): readonly CallDraft[] {
	return graph.nodes.flatMap((node) => {
		const component = node.parameters;
		if (!component) return [];
		const self = node.inputs.find((i) => i.id === "self")?.binding;
		return [
			{
				id: node.id,
				existing: true,
				revision: graph.revision,
				graphId: graph.graphId,
				choiceGraph: graph,
				name: node.name,
				values: component.defaults,
				op: choice(
					component,
					self?.kind === "connection" ? self.source : undefined,
				),
			},
		];
	});
}

/** The rules for calls that are not confirmed yet. They are refreshed when the graph
 * moves on, submitted once complete, and taken back in order with confirmed edits. */
export class IncompleteCalls implements CallActions {
	private readonly store: CallSession;
	private readonly listeners = new Set<() => void>();
	private stored: ReturnType<CallSession["read"]>;
	private confirmed: readonly CallDraft[];
	private state: CallState;
	/** Refused values that may be sent once more unchanged, and the graph to send them to. */
	private readonly retry = new WeakMap<CallDraft["values"], GraphSnapshot>();
	private connected = false;
	private closed = false;
	private leave = () => {};
	private following = false;
	private holders = 0;
	/** What the outstanding refreshes were started for. Any change replaces them all. */
	private refreshing?: {
		readonly graph: GraphSnapshot;
		readonly drafts: readonly CallDraft[];
	};
	private readonly timers = new Set<unknown>();

	constructor(private readonly backend: CallBackend) {
		const { graph, history } = backend.read();
		this.store = new CallSession(graph, history.position);
		this.stored = this.store.read();
		this.confirmed = confirmedCards(graph);
		this.state = this.project();
		this.store.subscribe(() => {
			if (!this.following) this.changed();
		});
	}
	read = () => this.state;
	/** Hears about every change to the backend as well, once the calls have followed it. */
	subscribe = (listener: () => void) => {
		if (this.closed) return () => {};
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	/** Follow the backend until the returned function is called. It can connect again. */
	connect() {
		const leave = this.backend.subscribe(() => this.follow());
		this.connected = true;
		this.leave = () => {
			leave();
			this.connected = false;
			this.stopRefreshing();
		};
		this.follow();
		return this.leave;
	}
	/** Stop for good and tell nobody. A call that is still running is no longer shown,
	 * because only the promise of its action can say how it ended. */
	close() {
		if (this.closed) return;
		this.leave();
		this.closed = true;
		this.listeners.clear();
		this.store.release();
		const { pending, drafts } = this.stored;
		if (pending === undefined) return;
		this.stored = {
			...this.stored,
			pending: undefined,
			drafts: drafts.filter((c) => c.id !== pending),
		};
		this.state = this.project();
	}

	private project(): CallState {
		const { drafts, removed, pending, created } = this.stored;
		const waiting = new Set(drafts.map((d) => d.id));
		return {
			cards: [...this.confirmed.filter((c) => !waiting.has(c.id)), ...drafts],
			drafts,
			removed,
			pending,
			created,
		};
	}
	private follow() {
		const { graph, history } = this.backend.read();
		// Announce the graph and the calls that follow from it together.
		this.following = true;
		this.store.sync(graph, history.position);
		this.following = false;
		this.changed();
	}
	private changed() {
		if (this.closed) return;
		const next = this.store.read();
		if (next !== this.stored) {
			if (next.graph && next.graph !== this.stored.graph)
				this.confirmed = confirmedCards(next.graph);
			this.stored = next;
			this.state = this.project();
		}
		notifySubscribers(this.listeners);
		if (!this.connected) return;
		this.refreshOutdated();
		this.resume();
	}
	/** The graph that an edit can be made against now, if there is one. */
	private editable() {
		const { graph, pending } = this.store.read();
		return pending === undefined && canEdit(this.backend.read())
			? graph
			: undefined;
	}

	private stopRefreshing() {
		this.refreshing = undefined;
		for (const timer of this.timers) clearTimeout(timer);
		this.timers.clear();
	}
	private refreshOutdated() {
		const graph = this.editable();
		const { drafts } = this.store.read();
		if (!graph) return this.stopRefreshing();
		if (this.refreshing?.graph === graph && this.refreshing.drafts === drafts)
			return;
		this.stopRefreshing();
		const run = { graph, drafts };
		this.refreshing = run;
		for (const card of drafts) {
			const moved =
				card.graphId !== graph.graphId || card.revision !== graph.revision;
			// Metadata can change without a new revision, and then replaces the graph.
			const outdated =
				!card.existing &&
				card.graphId === graph.graphId &&
				card.choiceGraph !== graph;
			if ((!card.stale && moved) || outdated) void this.refresh(card, run);
		}
	}
	private async refresh(
		card: CallDraft,
		run: NonNullable<typeof this.refreshing>,
		attempt = 0,
	): Promise<void> {
		// Refreshing one card can start another run before the loop reaches the next.
		if (this.refreshing !== run) return;
		const { graph } = run;
		const key = operationId(card);
		if (this.store.settle(card)) return;
		try {
			if (card.existing && card.error && this.canRetry(card, graph))
				return this.store.refresh(graph, card, {
					...card,
					revision: graph.revision,
					choiceGraph: graph,
				});
			if (card.graphId !== graph.graphId || card.existing)
				throw Error("Workflow changed. Discard and edit this card again.");
			const { producer } = card.op;
			const result = await this.backend.discover({
				graphId: graph.graphId,
				revision: graph.revision,
				context: producer
					? { kind: "append", producer: currentOutput(graph, producer) }
					: { kind: "source" },
			});
			if (this.refreshing !== run) return;
			if (result.kind === "unavailable") {
				if (!result.retryable) throw Error(result.message);
				const timer = setTimeout(
					() => {
						this.timers.delete(timer);
						void this.refresh(card, run, attempt + 1);
					},
					attempt === 0 ? 500 : 1000,
				);
				this.timers.add(timer);
				return;
			}
			const component =
				result.kind === "components"
					? // A source query can offer the same function for an output as well.
						result.components.find(
							(c) => c.key === key && (producer || !c.producer),
						)
					: undefined;
			if (
				!component ||
				component.unavailable ||
				component.arguments.length !== card.op.arguments.length ||
				component.arguments.some(
					(a, i) => a.label !== card.op.arguments[i]?.label,
				)
			)
				throw Error("Function changed. Choose it again.");
			const values = card.values.map((value, i) =>
				refreshFeed(graph, component.arguments[i], card.ports?.[i], value),
			);
			const lost = card.values.findIndex((value, i) => value && !values[i]);
			this.store.refresh(graph, card, {
				...card,
				stale: false,
				error: card.stale ? undefined : card.error,
				revision: graph.revision,
				choiceGraph: graph,
				op: { ...card.op, component, arguments: component.arguments },
				values,
				ports: card.ports?.map((port, i) => (values[i] ? port : undefined)),
				...(lost >= 0 && {
					submitAfterRefresh: false,
					error: `Connection lost for ${component.arguments[lost]?.label}. Check this input before continuing.`,
				}),
			});
		} catch (error) {
			if (this.refreshing === run)
				this.store.refresh(graph, card, {
					...card,
					error:
						error instanceof Error
							? error.message
							: "Could not refresh inputs.",
					choiceGraph: graph,
					stale: true,
				});
		}
	}

	/** Submit a call that was completed while its choices were refreshing. */
	private resume() {
		if (!this.connected || this.holders) return;
		const graph = this.editable();
		if (!graph) return;
		const ready = this.store
			.read()
			.drafts.find(
				(c) =>
					c.submitAfterRefresh &&
					!c.stale &&
					c.graphId === graph.graphId &&
					c.revision === graph.revision &&
					c.choiceGraph === graph,
			);
		if (ready) void this.update(ready);
	}
	hold() {
		let holding = true;
		this.holders++;
		return ({ resume = true }: { readonly resume?: boolean } = {}) => {
			if (!holding) return;
			holding = false;
			this.holders--;
			if (resume) this.resume();
		};
	}

	private async update(card: CallDraft) {
		const graph = this.editable();
		if (!graph) return card.id;
		return this.store.update(
			// Submitting takes a queued call out of the queue. Waiting puts it back.
			{ ...card, submitAfterRefresh: false },
			async ({ show, created }) => {
				const { op, values, attachment } = card;
				const call = {
					operationId: operationId(card),
					producer: op.producer && currentOutput(graph, op.producer),
					values,
				};
				const answer = this.backend.commit({
					graphId: graph.graphId,
					baseRevision: graph.revision,
					commands: [
						card.existing
							? { kind: "configure", nodeId: card.id, ...call }
							: { kind: "create", name: card.name, ...call },
					],
					...(attachment && { attachment }),
				});
				// A backend that applies edits at once is already past this one.
				if (this.backend.read().pending) show();
				const result = await answer;
				if (
					result.status === "rejected" &&
					card.existing &&
					result.restored !== undefined
				)
					this.retry.set(values, { ...graph, revision: result.restored });
				const problem = editProblem(result);
				if (problem) throw Error(problem);
				if (result.status !== "committed" || card.existing) return;
				const [id] = result.affected;
				if (id) created(id);
			},
			card.choiceGraph !== graph,
		);
	}
	private canRetry(card: CallDraft, graph: GraphSnapshot) {
		const allowed = this.retry.get(card.values);
		return (
			allowed?.graphId === graph.graphId && allowed.revision === graph.revision
		);
	}
	private find(id: string) {
		return this.state.cards.find((c) => c.id === id);
	}

	async start(component: ComponentDescriptor) {
		const op = choice(component, component.producer);
		const { graph, drafts } = this.store.read();
		const { name, values } = startCall(
			op,
			[...(graph?.nodes ?? []), ...drafts].map((n) => n.name),
		);
		return this.update({
			id: crypto.randomUUID(),
			op,
			name,
			values,
			revision: graph?.revision,
			graphId: graph?.graphId,
			choiceGraph: graph,
		});
	}
	async change(
		id: string,
		index: number,
		input: string | ArgumentFile["file"],
		{ live = false }: { readonly live?: boolean } = {},
	) {
		const card = this.find(id);
		if (!card || card.stale) return id;
		const { op, choiceGraph } = card;
		const file = typeof input === "string" ? undefined : input;
		const value = typeof input === "string" ? input : selectedFile;
		let values: readonly string[];
		try {
			values = bindArgument(op, card.values, index, value, choiceGraph, id);
		} catch (error) {
			if (this.editable()) this.store.explain(card, error);
			return id;
		}
		if (!file && card.values[index] === values[index]) {
			const graph = this.editable();
			if (!graph || this.store.settle(card)) return id;
			if (!card.error || !this.canRetry(card, graph)) return id;
			// Unchanged values run once more, not on every Enter.
			this.retry.delete(card.values);
			return this.update({ ...card, error: undefined });
		}
		// Other edits still need submitting once this one is restored.
		if (
			card.error &&
			this.editable() &&
			values.every((v, i) => v === op.defaults?.[i]) &&
			this.store.cancelArgument(card, index)
		)
			return id;
		const liveChoices = new Map(card.liveChoices);
		const label = op.arguments[index]?.label;
		if (label) {
			if (live) liveChoices.set(label, value);
			else liveChoices.delete(label);
		}
		return this.update({
			...card,
			liveChoices,
			attachment: file
				? { file, index }
				: card.attachment?.index === index
					? undefined
					: card.attachment,
			error: undefined,
			ports: values.map((v, i) =>
				i !== index && card.ports?.[i]
					? card.ports[i]
					: choiceGraph && feedPort(choiceGraph, op.arguments[i], v),
			),
			values,
		});
	}
	async rename(id: string, name: string) {
		const card = this.find(id);
		return card ? this.update({ ...card, name }) : id;
	}
	cancelArgument(id: string, index: number) {
		const card = this.find(id);
		const graph = this.editable();
		if (!card || !graph) return;
		const restored = this.store.cancelArgument(card, index);
		// Allow Enter to submit the remaining edits without retyping them.
		if (restored?.draft && card.revision === graph.revision)
			this.retry.set(restored.draft.values, graph);
		return restored?.value;
	}
	discard(id: string) {
		const card = this.find(id);
		if (card && this.editable()) this.store.discard(card);
	}
	/** Forget every call that is not confirmed, also those that Redo could return. One that
	 * is running goes on. */
	clear() {
		this.store.clear();
	}
	targets(producer: PortRef): readonly TargetChoice[] {
		const graph = this.editable();
		return graph ? argumentTargets(graph, producer, this.state.cards) : [];
	}
	/** Take back the latest call if it is next. False means confirmed history is. */
	undo() {
		return this.store.undo();
	}
	/** Pass `request` to tell this step from others that can overlap it. */
	redo(request: object) {
		return this.store.restore(request);
	}
	/** Wait for a redo that has landed to say so. Returns nothing if there is none. */
	explained() {
		return this.store.explained();
	}
	/** Say where that step landed, or nothing if it did not happen. */
	endRedo(request: object, landed?: number) {
		this.store.endRedo(request, landed);
	}
}
