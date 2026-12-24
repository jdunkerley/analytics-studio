import type { EditResult } from "./edits";
import type { GraphResults } from "./results";
import type { WorkflowSession } from "./session";
import {
	canEdit,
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
	// The evaluated draft waits for the user to confirm renames.
	let confirming = false;
	function draft(): SourceDraft | undefined {
		if (typed) return typed;
		const { status, source, diagnostic, pendingStepId } = seen;
		if (status === "applied" || pendingStepId !== undefined) return;
		return {
			source,
			baseRevision: confirmed.graph.revision,
			status:
				status === "invalid" ? "invalid" : confirming ? "editing" : "pending",
			...(diagnostic !== undefined && { diagnostic }),
		};
	}
	const project = (): SessionState =>
		Object.freeze({
			...confirmed,
			logs: seen.logs,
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
		confirming = false;
		if (next.status === "applied") {
			const { document } = confirmed;
			confirmed = confirm();
			if (typed)
				typed =
					document === confirmed.document
						? { ...typed, baseRevision: confirmed.graph.revision }
						: { ...typed, status: "conflict" };
		}
		// An evaluated draft still counts as pending until submit applies it.
		if (next.status !== "draft") publish();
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
		const revision = engine.read().revision + 1;
		engine[action]();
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
		async submit({ confirmRenames = false } = {}) {
			const { draft, pending } = state;
			if (closed() || pending) return conflict();
			if (!draft) return { status: "unchanged" };
			if (draft.status === "conflict" || draft.status === "pending")
				return conflict();
			const text = draft.source;
			const handedOver = !!typed;
			const before = seen;
			typed = undefined;
			// The engine skips text it has already evaluated, and then announces nothing.
			const evaluated = engine.edit(text);
			if (handedOver && seen === before) publish();
			await evaluated;
			if (closed()) return conflict();
			const result = engine.read();
			if (typed || result.source !== text) return { status: "superseded" };
			if (result.status === "invalid")
				return {
					status: "rejected",
					message: result.diagnostic ?? "Evaluation failed",
				};
			if (result.status !== "draft") return { status: "superseded" };
			const renames = engine.ambiguousRenames;
			if (renames.length && !confirmRenames) {
				confirming = true;
				publish();
				return { status: "confirm", renames };
			}
			engine.apply(true);
			return {
				status: "committed",
				revision: result.revision,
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
