import type { EditFailure, GraphEdit } from "./edits";
import { type GraphInput, type GraphSnapshot, graphEdges } from "./graph";
import type { Step, WorkflowSnapshot } from "./index";
import { projectResults, stepResults } from "./results";
import { immutableGraph } from "./session";
import type { SessionCore, SessionState } from "./studio-session";

const message = "This project is read-only.";

function inputs(step: Step): GraphInput[] {
	let primary = false;
	return (step.bindings ?? []).map((input) => {
		const role =
			input.kind === "scalar" ? "parameter" : primary ? "secondary" : "primary";
		if (role === "primary") primary = true;
		return {
			id: input.argument,
			type: input.kind,
			role,
			required: true,
			binding:
				input.stepId !== undefined
					? {
							kind: "connection",
							source: { nodeId: input.stepId, portId: "result" },
						}
					: { kind: "literal", value: input.literal },
		};
	});
}
function project(graphId: string, snapshot: WorkflowSnapshot): GraphSnapshot {
	const graph = immutableGraph(
		{
			graphId,
			capabilities: { source: true, execution: true, history: false },
			nodes: snapshot.steps.map((step) => ({
				id: step.id,
				name: step.name,
				expression: step.expression,
				inputs: inputs(step),
				outputs: [{ id: "result", type: step.result.kind }],
			})),
		},
		0,
	);
	graphEdges(graph);
	return graph;
}

function results(graph: GraphSnapshot, snapshot: WorkflowSnapshot) {
	try {
		return projectResults(graph, stepResults(snapshot));
	} catch {
		// Cards explain that a result is unavailable. Code stays readable.
	}
}

/** Copy plain data, so that a caller changing its own copy cannot change the session. */
function detach<T>(value: T): T {
	if (typeof value !== "object" || value === null) return value;
	const copy = Array.isArray(value)
		? value.map(detach)
		: Object.fromEntries(
				Object.entries(value).map(([key, entry]) => [key, detach(entry)]),
			);
	return Object.freeze(copy) as T;
}

/** Show an evaluated snapshot as a session without edits. Use a fresh graph ID for each one. */
export function readOnlySession(
	graphId: string,
	snapshot: WorkflowSnapshot,
): SessionCore {
	const document = detach(snapshot);
	const graph = project(graphId, document);
	const open: SessionState = Object.freeze({
		graph,
		capabilities: Object.freeze({
			code: "read",
			execution: true,
			history: false,
		}),
		document,
		results: results(graph, document),
		logs: document.logs,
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
