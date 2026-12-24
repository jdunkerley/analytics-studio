import type { EditResult } from "./edits";
import type { StructuredGraph } from "./structured";
import type {
	SessionCapabilities,
	SessionCore,
	SessionState,
} from "./studio-session";
import { notifySubscribers } from "./subscribers";

const capabilities: SessionCapabilities = Object.freeze({
	code: "none",
	execution: false,
	history: true,
	createSource: true,
	append: true,
	configure: true,
	rename: true,
	connect: true,
	insert: true,
	bypass: true,
	move: true,
	delete: true,
});

const logs: readonly string[] = Object.freeze([]);

/** Present a Structured graph as a session. It also follows edits made directly on the graph. */
export function structuredSession(graph: StructuredGraph): SessionCore {
	function project(connection: SessionState["connection"]): SessionState {
		return Object.freeze({
			graph: graph.readGraph(),
			capabilities,
			logs,
			connection,
			history: Object.freeze({
				position: graph.historyPosition,
				canUndo: graph.canUndo,
				canRedo: graph.canRedo,
			}),
		});
	}
	let state = project("open");
	const listeners = new Set<() => void>();
	const leave = graph.subscribe(() => {
		// A session opened while a revision is announced already shows it.
		if (graph.readGraph() === state.graph) return;
		state = project("open");
		notifySubscribers(listeners);
	});
	const closed = () => state.connection === "closed";
	const conflict = () => ({
		status: "conflict" as const,
		revision: state.graph.revision,
	});
	async function restore(action: "undo" | "redo"): Promise<EditResult> {
		if (closed()) return conflict();
		const restored = graph[action]();
		if (!restored) return { status: "unchanged" };
		return {
			status: "committed",
			revision: restored.revision,
			description: action,
			affected: [],
		};
	}
	return {
		read: () => state,
		subscribe(listener) {
			if (closed()) return () => {};
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async discover(request) {
			return closed() ? { kind: "conflict" } : graph.discover(request);
		},
		async preview(edit) {
			return closed() ? conflict() : graph.previewGraphEdit(edit);
		},
		async commit(edit) {
			// The graph applies the edit before its first await and announces it then too, unless
			// a subscriber made it. That one is announced after the earlier revision.
			return closed() ? conflict() : graph.commitGraphEdit(edit);
		},
		undo: () => restore("undo"),
		redo: () => restore("redo"),
		close() {
			if (closed()) return;
			leave();
			listeners.clear();
			state = project("closed");
		},
	};
}
