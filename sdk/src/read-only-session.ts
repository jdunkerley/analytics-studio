import type { EditFailure, GraphEdit } from "./edits";
import { type GraphSnapshot, graphEdges } from "./graph";
import type { WorkflowSnapshot } from "./index";
import { projectResults, stepResults } from "./results";
import { immutableGraph } from "./session";
import { stepGraph } from "./step-graph";
import type { SessionCore, SessionState } from "./studio-session";

const message = "This project is read-only.";

function results(graph: GraphSnapshot, snapshot: WorkflowSnapshot) {
	try {
		return projectResults(graph, stepResults(snapshot));
	} catch {
		// Cards explain that a result is unavailable. Code stays readable.
	}
}

/** Show an evaluated snapshot as a session without edits. Use a fresh graph ID for each one. */
export function readOnlySession(
	graphId: string,
	snapshot: WorkflowSnapshot,
): SessionCore {
	const graph = immutableGraph(stepGraph(graphId, snapshot), 0);
	graphEdges(graph);
	const open: SessionState = Object.freeze({
		graph,
		capabilities: Object.freeze({
			code: "read",
			execution: true,
			history: false,
		}),
		document: snapshot,
		results: results(graph, snapshot),
		logs: snapshot.logs,
		connection: "open",
		history: Object.freeze({ position: 0, canUndo: false, canRedo: false }),
	});
	let state = open;
	const current = (id: string, revision: number) =>
		state === open && id === graph.graphId && revision === graph.revision;
	const conflict = { status: "conflict", revision: graph.revision } as const;
	async function refuse(edit: GraphEdit): Promise<EditFailure> {
		return current(edit.graphId, edit.baseRevision)
			? { status: "rejected", message }
			: conflict;
	}
	async function restore(): Promise<EditFailure> {
		return state === open ? { status: "unchanged" } : conflict;
	}
	return {
		read: () => state,
		// Nothing changes while the session is open, so there is nothing to announce.
		subscribe: () => () => {},
		async discover(request) {
			return current(request.graphId, request.revision)
				? { kind: "unavailable", message }
				: { kind: "conflict" };
		},
		preview: refuse,
		commit: refuse,
		undo: restore,
		redo: restore,
		close() {
			if (state === open)
				state = Object.freeze({ ...open, connection: "closed" });
		},
	};
}
