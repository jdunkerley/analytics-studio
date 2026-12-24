import { feedPort, missingArguments } from "./arguments";
import type { GraphSnapshot, Operation, PortRef } from "./index";
import { notifySubscribers } from "./subscribers";
export type CallChoice = Omit<Operation, "append"> &
	Partial<Pick<Operation, "append">>;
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

interface CallState {
	readonly graph?: GraphSnapshot;
	readonly drafts: readonly CallDraft[];
	readonly removed: readonly CallDraft[];
	readonly pending?: string;
}
function sameRevision(a?: GraphSnapshot, b?: GraphSnapshot) {
	return a?.graphId === b?.graphId && a?.revision === b?.revision;
}
function upsert(cards: readonly CallDraft[], card: CallDraft) {
	return cards.some((c) => c.id === card.id)
		? cards.map((c) => (c.id === card.id ? card : c))
		: [...cards, card];
}
/** Incomplete calls sit alongside the confirmed graph and never enter execution history. */
export class CallSession {
	private state: CallState;
	private listeners = new Set<() => void>();
	// Graph revisions advance on Undo too. Anchor drafts to the confirmed
	// history cursor so refreshing a draft never changes its undo order.
	private positions = new Map<string, number>();
	private position: number;
	private redoRequested = false;
	constructor(graph?: GraphSnapshot, position = 0) {
		this.position = position;
		this.state = { graph, drafts: [], removed: [] };
	}
	read = () => this.state;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private publish(patch: Partial<CallState>) {
		const snapshot = { ...this.state, ...patch };
		if (patch.drafts || patch.removed) {
			const positions = new Map<string, number>();
			for (const card of [...snapshot.drafts, ...snapshot.removed])
				positions.set(card.id, this.positions.get(card.id) ?? this.position);
			this.positions = positions;
		}
		this.state = snapshot;
		notifySubscribers(this.listeners);
		return snapshot;
	}
	sync(graph?: GraphSnapshot, position = this.position) {
		const prev = this.state.graph;
		if (this.position === position && sameRevision(prev, graph)) {
			if (
				prev?.nodes !== graph?.nodes ||
				prev?.capabilities !== graph?.capabilities
			)
				this.publish({ graph });
			return;
		}
		const branched = position > this.position && !this.redoRequested;
		this.position = position;
		this.redoRequested = false;
		this.publish({
			graph,
			...(branched && this.state.removed.length ? { removed: [] } : {}),
		});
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
			...(card.attachment?.index === index && {
				attachment: undefined,
				error: "Other argument changes have not been applied.",
			}),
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
	discard = (card: CallDraft) => {
		const { drafts, removed, pending } = this.state;
		if (pending === undefined && drafts.includes(card))
			this.publish({
				drafts: drafts.filter((c) => c !== card),
				removed: [...removed, card],
			});
	};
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
	cancelRedo = () => {
		this.redoRequested = false;
	};
	/** A later draft becomes eligible after its preceding confirmed Redo. */
	restore = () => {
		const { drafts, removed, pending } = this.state;
		const card = removed.at(-1);
		if (!card) return false;
		if ((this.positions.get(card.id) ?? this.position) > this.position) {
			this.redoRequested = true;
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
	async update(
		card: CallDraft,
		write: () => Promise<void>,
		showPending = true,
		awaitingMetadata = false,
	) {
		const { graph, drafts, pending } = this.state;
		if (pending !== undefined || card.stale) return;
		if (
			card.graphId !== graph?.graphId ||
			(graph && card.existing && card.revision !== graph.revision)
		) {
			return this.markStale(card);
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
				drafts: upsert(
					drafts,
					incomplete && !card.submitAfterRefresh
						? card
						: { ...card, submitAfterRefresh: !incomplete },
				),
			});
			return;
		}
		const submitted = this.publish({
			pending: card.id,
			removed: [],
			drafts: showPending ? upsert(drafts, card) : drafts,
		});
		// Only sync can publish while pending. Even a temporary disconnect
		// replaces this snapshot, while an equivalent graph leaves it intact.
		if (submitted !== this.state) return this.markStale(card);
		try {
			await write();
		} catch (e) {
			this.publish({
				pending: undefined,
				drafts: upsert(this.state.drafts, {
					...card,
					error: e instanceof Error ? e.message : "Unable to save.",
				}),
			});
			return;
		}
		this.publish({
			pending: undefined,
			drafts: this.state.drafts.filter((c) => c.id !== card.id),
		});
	}
}
