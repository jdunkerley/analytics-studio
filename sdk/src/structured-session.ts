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

/** Present a Structured graph as a session. Edit the graph only through it. */
export function structuredSession(graph: StructuredGraph): SessionCore {
	function project(connection: SessionState["connection"]): SessionState {
		return Object.freeze({
			graph: graph.readGraph(),
			capabilities,
			logs: [],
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
	function publish() {
		state = project(state.connection);
		notifySubscribers(listeners);
	}
	const closed = () => state.connection === "closed";
	const conflict = () => ({
		status: "conflict" as const,
		revision: state.graph.revision,
	});
	async function restore(action: "undo" | "redo"): Promise<EditResult> {
		if (closed()) return conflict();
		if (!(action === "undo" ? graph.canUndo : graph.canRedo))
			return { status: "unchanged" };
		graph[action]();
		// A subscriber can edit again before publish returns.
		const { revision } = graph.readGraph();
		publish();
		return {
			status: "committed",
			revision,
			description: action,
			affected: [],
		};
	}
	return {
		read: () => state,
		subscribe(listener) {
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
		commit(edit) {
			if (closed()) return Promise.resolve(conflict());
			const before = graph.readGraph();
			// The graph applies the edit before its first await.
			const result = graph.commitGraphEdit(edit);
			if (graph.readGraph() !== before) publish();
			return result;
		},
		undo: () => restore("undo"),
		redo: () => restore("redo"),
		close() {
			if (closed()) return;
			listeners.clear();
			state = project("closed");
		},
	};
}
