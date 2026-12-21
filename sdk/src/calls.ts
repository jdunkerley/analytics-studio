import { missingArguments } from "./arguments";
import type { GraphSnapshot, Operation, PortRef } from "./index";
import { notifySubscribers } from "./subscribers";
export type CallChoice = Omit<Operation, "append"> &
	Partial<Pick<Operation, "append">>;
export type CallDraft = {
	id: string;
	op: CallChoice;
	name: string;
	values: readonly string[];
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
	constructor(graph?: GraphSnapshot) {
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
		this.state = snapshot;
		notifySubscribers(this.listeners);
		return snapshot;
	}
	sync(graph?: GraphSnapshot) {
		const prev = this.state.graph;
		if (sameRevision(prev, graph)) return;
		this.publish({ graph });
	}
	refresh(target: GraphSnapshot, before: CallDraft, after: CallDraft) {
		const { drafts, pending, graph } = this.state;
		if (!sameRevision(target, graph) || before.id !== after.id) return;
		if (pending === undefined && drafts.includes(before))
			this.publish({ drafts: drafts.map((c) => (c === before ? after : c)) });
	}
	discard = (card: CallDraft) => {
		const { drafts, removed, pending } = this.state;
		if (pending === undefined && drafts.includes(card))
			this.publish({
				drafts: drafts.filter((c) => c !== card),
				removed: [...removed, card],
			});
	};
	undo = () => {
		const card = this.state.drafts.at(-1);
		if (card) this.discard(card);
	};
	restore = () => {
		const { drafts, removed, pending } = this.state;
		const card = removed.at(-1);
		if (card && pending === undefined)
			this.publish({
				drafts: upsert(drafts, card),
				removed: removed.slice(0, -1),
			});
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
			graph.revision !== card.revision;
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
