import type { EditResult } from "./edits";
import type { GraphResults } from "./results";
import type { WorkflowSession } from "./session";
import {
	canEdit,
	type Rename,
	type SessionCore,
	type SessionState,
	type SourceDraft,
	type SourceDrafts,
} from "./studio-session";
import { notifySubscribers } from "./subscribers";

function results(engine: WorkflowSession): GraphResults | undefined {
	try {
		return engine.readResults();
	} catch {
		// Cards explain that a result is unavailable. The document stays editable.
	}
}

/** Whether the user approved exactly these renames, in any order. */
export function approves(
	approved: readonly Rename[],
	renames: readonly Rename[],
) {
	if (approved.length !== renames.length) return false;
	// Each approved pair counts once: two steps may share a name, so the same
	// pair can appear twice.
	const left = [...approved];
	return renames.every(({ from, to }) => {
		const at = left.findIndex((pair) => pair.from === from && pair.to === to);
		if (at < 0) return false;
		left.splice(at, 1);
		return true;
	});
}

/** Present a source-backed engine as a session. It also follows edits made directly on the engine. */
export function sourceSession(engine: WorkflowSession): SessionCore {
	// The engine hides its graph while it waits, so hold everything that was
	// last confirmed and replace it together.
	function confirm() {
		const graph = engine.readGraph();
		const { capabilities } = engine;
		if (!graph || !capabilities || !engine.graphControls)
			throw Error("Open an applied document that supports graph editing.");
		return {
			graph,
			capabilities,
			document: engine.read().snapshot,
			results: results(engine),
			history: Object.freeze({
				position: engine.historyPosition,
				canUndo: engine.canUndo,
				canRedo: engine.canRedo,
			}),
		};
	}
	let confirmed = confirm();
	let connection: SessionState["connection"] = "open";
	const closed = () => connection === "closed";
	let seen = engine.read();
	function pending(): SessionState["pending"] {
		const { status, pendingStepId } = seen;
		if (closed() || status !== "pending" || !pendingStepId) return;
		const known = confirmed.graph.nodes.some((n) => n.id === pendingStepId);
		return { kind: "edit", ...(known && { nodeId: pendingStepId }) };
	}
	// Text not yet handed to the engine. It takes precedence over the engine's own draft.
	let typed: SourceDraft | undefined;
	// The evaluated draft waits for the user, to confirm renames or to submit it.
	let waiting = false;
	// The engine revision that submit is evaluating.
	let submitting: number | undefined;
	let { logs } = seen;
	// The engine keeps the log of a superseded run and repeats it in later states.
	let hiddenLogs: SessionState["logs"] | undefined;
	function draft(): SourceDraft | undefined {
		if (typed) return typed;
		const { status, source, diagnostic, pendingStepId } = seen;
		if (status === "applied" || pendingStepId !== undefined) return;
		return {
			source,
			baseRevision: confirmed.graph.revision,
			status:
				status === "invalid"
					? "invalid"
					: waiting || closed()
						? "editing"
						: "pending",
			...(diagnostic !== undefined && { diagnostic }),
		};
	}
	const project = (): SessionState =>
		Object.freeze({
			...confirmed,
			logs,
			draft: draft(),
			pending: pending(),
			connection,
		});
	let state = project();
	const listeners = new Set<() => void>();
	function publish() {
		state = project();
		notifySubscribers(listeners);
	}
	engine.subscribe(() => {
		const next = engine.read();
		// An earlier engine subscriber can act again, which announces the newest state first.
		if (next === seen) return;
		seen = next;
		const applied = next.status === "applied";
		// Newer text has superseded this Code, so its outcome must not show.
		if (
			typed &&
			!state.pending &&
			!applied &&
			next.pendingStepId === undefined
		) {
			hiddenLogs = next.logs;
			return;
		}
		// Hidden Code can still be applied by the engine's owner, and then its log belongs to the document.
		const replaced = applied && next.snapshot !== confirmed.document;
		if (replaced || next.logs !== hiddenLogs) logs = next.logs;
		const evaluated = next.status === "draft";
		waiting = evaluated && next.revision !== submitting;
		if (applied) {
			confirmed = confirm();
			if (typed)
				typed = replaced
					? { ...typed, status: "conflict" }
					: { ...typed, baseRevision: confirmed.graph.revision };
		}
		// Work about to be applied still counts as pending.
		if (!evaluated || waiting) publish();
	});
	const conflict = () => ({
		status: "conflict" as const,
		revision: state.graph.revision,
	});
	async function restore(action: "undo" | "redo"): Promise<EditResult> {
		if (!canEdit(state)) return conflict();
		if (!(action === "undo" ? engine.canUndo : engine.canRedo))
			return { status: "unchanged" };
		// The engine restores at the next revision. A subscriber can move past it before this returns.
		const before = engine.read();
		engine[action]();
		// An engine closed by its owner ignores the request.
		if (engine.read() === before) return conflict();
		const revision = before.revision + 1;
		return { status: "committed", revision, description: action, affected: [] };
	}
	const source: SourceDrafts = {
		submitDelay: 0,
		change(text) {
			if (closed()) return;
			if (text === confirmed.document.source) return source.discard();
			typed = {
				source: text,
				baseRevision: typed?.baseRevision ?? confirmed.graph.revision,
				status: typed?.status === "conflict" ? "conflict" : "editing",
			};
			publish();
		},
		async submit({ confirmRenames = [] } = {}) {
			const { draft, pending } = state;
			if (closed() || pending) return conflict();
			if (!draft) return { status: "unchanged" };
			if (draft.status === "conflict" || draft.status === "pending")
				return conflict();
			const text = draft.source;
			const handedOver = typed;
			const before = seen;
			typed = undefined;
			// The engine skips text it has already evaluated, and then announces nothing.
			const evaluated = engine.edit(text);
			const { revision, source } = engine.read();
			const started = seen !== before;
			if (source !== text) {
				// A subscriber replaced the text while it was announced.
				if (started) return { status: "superseded" };
				// The engine's owner has closed it, so keep the text.
				typed = handedOver;
				return conflict();
			}
			if (started) submitting = revision;
			else if (handedOver) {
				// While it still runs, the engine repeats the log of the run before it.
				if (seen.status !== "pending") logs = seen.logs;
				publish();
			}
			await evaluated;
			if (closed()) return conflict();
			const result = engine.read();
			if (typed || result.revision !== revision)
				return { status: "superseded" };
			if (result.status === "invalid")
				return {
					status: "rejected",
					message: result.diagnostic ?? "Evaluation failed",
				};
			if (result.status !== "draft") {
				if (started && result.status !== "applied") {
					// The run ended without an outcome, so stop waiting for one. A subscriber
					// may have run the same text again, or the engine's owner closed it.
					submitting = undefined;
					waiting = true;
					publish();
				}
				return engine.lastConfirmedGraph
					? { status: "superseded" }
					: conflict();
			}
			const renames = engine.ambiguousRenames;
			if (renames.length && !approves(confirmRenames, renames)) {
				waiting = true;
				publish();
				return { status: "confirm", renames };
			}
			engine.apply(true);
			// An engine closed by its owner ignores the request.
			if (engine.read() === result) return conflict();
			return {
				status: "committed",
				revision,
				description: "Edit Code",
				affected: [],
			};
		},
		discard() {
			if (closed() || !state.draft) return;
			typed = undefined;
			// Leave a card edit running. Only the engine's own draft needs restoring.
			if (seen.status === "applied" || seen.pendingStepId !== undefined)
				publish();
			else engine.discard();
		},
		complete: (selection) => (canEdit(state) ? engine.complete(selection) : []),
	};
	return {
		source,
		read: () => state,
		subscribe(listener) {
			if (closed()) return () => {};
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async discover(request) {
			return canEdit(state) ? engine.discover(request) : { kind: "conflict" };
		},
		async preview(edit) {
			return canEdit(state) ? engine.previewGraphEdit(edit) : conflict();
		},
		async commit(edit) {
			if (!canEdit(state)) return conflict();
			const result = await engine.commitGraphEdit(edit);
			return result.status === "conflict" ? conflict() : result;
		},
		undo: () => restore("undo"),
		redo: () => restore("redo"),
		close() {
			if (closed()) return;
			connection = "closed";
			listeners.clear();
			// Closing the engine also stops it announcing anything here.
			engine.close();
			state = project();
		},
	};
}
