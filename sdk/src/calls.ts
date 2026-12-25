import { feedPort, missingArguments } from "./arguments";
import type {
	ComponentDescriptor,
	ComponentInfo,
	GraphSnapshot,
	PortRef,
} from "./index";
import { notifySubscribers } from "./subscribers";
/** The component that a call was made from. Its `producer` is the output that the call is
 * added to. */
export interface CallChoice
	extends Pick<
		ComponentDescriptor,
		"label" | "name" | "arguments" | "producer"
	> {
	readonly id: string;
	readonly component?: ComponentInfo;
	readonly defaults?: readonly string[];
}
export type CallDraft = {
	attachment?: import("./edits").ArgumentFile;
	id: string;
	op: CallChoice;
	name: string;
	values: readonly string[];
	/** Live choices selected on the draft, keyed by parameter label. */
	liveChoices?: ReadonlyMap<string, string>;
	// Resolve each visible feed label against the revision that supplied its choices.
	choiceGraph?: GraphSnapshot;
	ports?: readonly (PortRef | undefined)[];
	existing?: boolean;
	revision?: number;
	stale?: boolean;
	submitAfterRefresh?: boolean;
	graphId?: string;
	error?: string;
};

interface CallStore {
	readonly graph?: GraphSnapshot;
	readonly drafts: readonly CallDraft[];
	readonly removed: readonly CallDraft[];
	readonly pending?: string;
	readonly created: ReadonlyMap<string, CallDraft["liveChoices"]>;
}
/** What a write tells the store while it runs. */
interface CallProgress {
	/** Show the submitted values, because the backend has to wait. */
	show(): void;
	/** Name the node that replaces the call once the write ends. */
	created(nodeId: string): void;
}
function sameRevision(a?: GraphSnapshot, b?: GraphSnapshot) {
	return a?.graphId === b?.graphId && a?.revision === b?.revision;
}
function upsert(cards: readonly CallDraft[], card: CallDraft) {
	return cards.some((c) => c.id === card.id)
		? cards.map((c) => (c.id === card.id ? card : c))
		: [...cards, card];
}
/** Whether an existing card differs from the confirmed one only by its explanation. */
function unedited({ existing, attachment, op, values }: CallDraft) {
	const { defaults } = op;
	return (
		!!existing &&
		!attachment &&
		defaults?.length === values.length &&
		values.every((v, i) => v === defaults[i])
	);
}
/** Incomplete calls sit alongside the confirmed graph and never enter execution history. */
export class CallSession {
	private state: CallStore;
	private listeners = new Set<() => void>();
	// Graph revisions advance on Undo too. Anchor drafts to the confirmed
	// history cursor so refreshing a draft never changes its undo order.
	private positions = new Map<string, number>();
	private position: number;
	/** Whoever asked for a confirmed redo and has not said how it ended. */
	private readonly redoRequests = new Set<object>();
	/** Steps forward since then, by revision, with the calls that each takes from Redo if
	 * it turns out to be a new edit. */
	private readonly unexplained = new Map<number, readonly CallDraft[]>();
	/** Told once every step forward is explained. */
	private readonly waiting = new Set<() => void>();
	// Counts changes of revision, position or project, but not of metadata alone.
	private moves = 0;
	constructor(graph?: GraphSnapshot, position = 0) {
		this.position = position;
		this.state = { graph, drafts: [], removed: [], created: new Map() };
	}
	read = () => this.state;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private publish(patch: Partial<CallStore>) {
		const snapshot = { ...this.state, ...patch };
		if (patch.drafts || patch.removed) {
			const positions = new Map<string, number>();
			for (const card of [...snapshot.drafts, ...snapshot.removed])
				positions.set(card.id, this.positions.get(card.id) ?? this.position);
			this.positions = positions;
		}
		this.state = snapshot;
		notifySubscribers(this.listeners);
	}
	sync(graph?: GraphSnapshot, position = this.position) {
		const prev = this.state.graph;
		if (this.position === position && sameRevision(prev, graph)) {
			if (prev !== graph) this.publish({ graph });
			return;
		}
		this.moves++;
		const { removed } = this.state;
		const forward = position > this.position && removed.length > 0;
		// Only the redo that is running can say whether this step is its own.
		const branched = forward && !this.redoRequests.size;
		if (forward && !branched && graph)
			this.unexplained.set(graph.revision, removed);
		this.position = position;
		this.publish({ graph, ...(branched && { removed: [] }) });
	}
	refresh(target: GraphSnapshot, before: CallDraft, after: CallDraft) {
		const { drafts, pending, graph } = this.state;
		if (!sameRevision(target, graph) || before.id !== after.id) return;
		if (pending === undefined && drafts.includes(before))
			this.publish({ drafts: drafts.map((c) => (c === before ? after : c)) });
	}
	/** Escape cancels a rejected replacement without putting it in Redo.
	 * Edits to other arguments stay in the returned draft. */
	cancelArgument = (card: CallDraft, index: number) => {
		const { drafts, pending } = this.state;
		const confirmed = card.op.defaults;
		if (this.settle(card)) return { value: card.values[index] ?? "" };
		if (
			pending !== undefined ||
			!drafts.includes(card) ||
			!card.existing ||
			!card.error ||
			!confirmed ||
			confirmed.length !== card.values.length ||
			card.values[index] === confirmed[index]
		)
			return;
		const value = confirmed[index] ?? "";
		if (card.values.every((v, i) => i === index || v === confirmed[i])) {
			this.publish({ drafts: drafts.filter((c) => c !== card) });
			return { value };
		}
		const { choiceGraph } = card;
		const draft: CallDraft = {
			...card,
			...(card.attachment?.index === index && { attachment: undefined }),
			error: "Other argument changes have not been applied.",
			values: card.values.map((v, i) => (i === index ? value : v)),
			ports: card.ports?.map((port, i) =>
				i !== index
					? port
					: choiceGraph && feedPort(choiceGraph, card.op.arguments[i], value),
			),
		};
		this.publish({ drafts: drafts.map((c) => (c === card ? draft : c)) });
		return { value, draft };
	};
	/** Show why a value could not be used. The card keeps the values it had. */
	explain(card: CallDraft, reason: unknown) {
		const { drafts, pending } = this.state;
		if (pending !== undefined) return;
		const error = reason instanceof Error ? reason.message : "Invalid value.";
		this.publish({ drafts: upsert(drafts, { ...card, error }) });
	}
	/** Drop an explanation that no edit is waiting behind. Returns false for any other card. */
	settle(card: CallDraft) {
		const { drafts, pending } = this.state;
		if (pending !== undefined || !drafts.includes(card) || !unedited(card))
			return false;
		this.publish({ drafts: drafts.filter((c) => c !== card) });
		return true;
	}
	discard = (card: CallDraft) => {
		const { drafts, removed, pending } = this.state;
		if (pending === undefined && drafts.includes(card))
			this.publish({
				drafts: drafts.filter((c) => c !== card),
				removed: [...removed, card],
			});
	};
	/** Forget every call for good, except one that is running. */
	clear() {
		const { drafts, removed, pending } = this.state;
		const running = drafts.filter((c) => c.id === pending);
		if (running.length < drafts.length || removed.length)
			this.publish({ drafts: running, removed: [] });
	}
	/** Return false to route this step to confirmed history. */
	undo = () => {
		const card = [...this.state.drafts]
			.reverse()
			.find(
				(d) => (this.positions.get(d.id) ?? this.position) >= this.position,
			);
		if (!card) return false;
		this.discard(card);
		return true;
	};
	/** Say how the confirmed Redo of this request ended: the revision where it landed, or
	 * none if it did not happen. Steps that no Redo explains were new edits. */
	endRedo = (request: object, landed?: number) => {
		this.redoRequests.delete(request);
		if (landed !== undefined) this.unexplained.delete(landed);
		if (!this.redoRequests.size && this.unexplained.size) {
			const replaced = new Set([...this.unexplained.values()].flat());
			this.unexplained.clear();
			this.publish({
				removed: this.state.removed.filter((c) => !replaced.has(c)),
			});
		}
		if (!this.unexplained.size) this.release();
	};
	/** Let everyone who waits look again, because the answer is here or no longer matters. */
	release() {
		for (const resume of this.waiting) resume();
		this.waiting.clear();
	}
	/** Wait until it is known which edits the last steps forward were, if it is not. */
	explained(): Promise<void> | undefined {
		if (!this.unexplained.size) return;
		return new Promise((resolve) => {
			this.waiting.add(resolve);
		});
	}
	/** A later draft becomes eligible after its preceding confirmed Redo. When this returns
	 * false, that Redo is `request` until `endRedo` says how it ended. */
	restore = (request: object) => {
		const { drafts, removed, pending } = this.state;
		const card = removed.at(-1);
		if (
			!card ||
			// A new edit may just have replaced it. A session never asks then, because its steps
			// wait until this is empty. It protects other callers of this class.
			this.unexplained.size ||
			(this.positions.get(card.id) ?? this.position) > this.position
		) {
			this.redoRequests.add(request);
			return false;
		}
		if (pending === undefined)
			this.publish({
				drafts: upsert(drafts, card),
				removed: removed.slice(0, -1),
			});
		return true;
	};
	private markStale(card: CallDraft) {
		this.publish({
			pending: undefined,
			drafts: upsert(this.state.drafts, {
				...card,
				stale: true,
				error: "Workflow changed. Discard and edit this card again.",
			}),
			removed: [],
		});
	}
	/** Keep, queue or submit a card. Resolves with the ID to find it by afterwards. */
	async update(
		card: CallDraft,
		write: (progress: CallProgress) => Promise<void>,
		awaitingMetadata = false,
	): Promise<string> {
		const { graph, drafts, pending } = this.state;
		if (pending !== undefined || card.stale) return card.id;
		if (
			card.graphId !== graph?.graphId ||
			(graph && card.existing && card.revision !== graph.revision)
		) {
			this.markStale(card);
			return card.id;
		}
		const incomplete = missingArguments(card.op, card.values).length > 0;
		const waiting =
			!!graph &&
			graph.graphId === card.graphId &&
			!card.existing &&
			(graph.revision !== card.revision || awaitingMetadata);
		if (incomplete || waiting) {
			this.publish({
				removed: [],
				// A submitted card is out of the queue. Only a complete one goes back into it.
				drafts: upsert(
					drafts,
					incomplete ? card : { ...card, submitAfterRefresh: true },
				),
			});
			return card.id;
		}
		const { moves } = this;
		this.publish({ pending: card.id, removed: [] });
		// A subscriber can move the graph on. Even a temporary disconnect counts, while
		// an equivalent graph does not.
		if (moves !== this.moves) {
			this.markStale(card);
			return card.id;
		}
		let created: string | undefined;
		try {
			await write({
				show: () => this.publish({ drafts: upsert(this.state.drafts, card) }),
				created(nodeId) {
					created = nodeId;
				},
			});
		} catch (e) {
			this.publish({
				pending: undefined,
				drafts: upsert(this.state.drafts, {
					...card,
					error: e instanceof Error ? e.message : "Unable to save.",
				}),
			});
			return card.id;
		}
		this.publish({
			pending: undefined,
			drafts: this.state.drafts.filter((c) => c.id !== card.id),
			...(created !== undefined && {
				created: new Map(this.state.created).set(created, card.liveChoices),
			}),
		});
		return created ?? card.id;
	}
}
