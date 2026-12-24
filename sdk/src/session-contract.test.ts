import {
	canEdit,
	type EditResult,
	type GraphEdit,
	type SessionCore,
	type SessionState,
	stepGraph,
	stepResults,
	type WorkflowSnapshot,
} from "./index";
import { projectResults } from "./results";
import { immutableGraph } from "./session";
import { editingContract, readingContract } from "./session-contract";
import { notifySubscribers } from "./subscribers";

/** The confirmed text, and the steps whose evaluation failed. */
interface Version {
	readonly source: string;
	readonly failed: readonly string[];
}

/** A backend that commits an edit even if its evaluation fails. None in this
 * repository does, so this one proves that half of the contract. Each line of its
 * text is a step such as \`a = 1\`, and one command sets an expression. */
function lenient() {
	let version: Version = { source: "a = 1\nb = 2", failed: [] };
	const past: Version[] = [];
	const future: Version[] = [];
	let revision = 0;
	let connection: SessionState["connection"] = "open";
	let pending: SessionState["pending"];
	let gate: Promise<boolean> | undefined;
	const project = ({ source, failed }: Version) => {
		const document: WorkflowSnapshot = {
			source,
			logs: [],
			steps: source.split("\n").map((line) => {
				const [name = "", expression = ""] = line.split(" = ");
				return {
					id: name,
					name,
					expression,
					result: { kind: "scalar", value: expression },
					blocked: failed.includes(name),
				};
			}),
		};
		const graph = immutableGraph(
			stepGraph("lenient", document, { history: true }),
			revision,
		);
		return {
			graph,
			document,
			results: projectResults(graph, stepResults(document)),
			diagnostics: failed.map((nodeId) => ({
				nodeId,
				message: "Cannot evaluate " + nodeId + ".",
			})),
			history: {
				position: past.length,
				canUndo: past.length > 0,
				canRedo: future.length > 0,
			},
		};
	};
	let confirmed = project(version);
	const snapshot = (): SessionState => ({
		...confirmed,
		logs: [],
		capabilities: {
			code: "read",
			execution: true,
			history: true,
			setExpression: true,
		},
		connection,
		pending,
	});
	let state = snapshot();
	const listeners = new Set<() => void>();
	function publish() {
		state = snapshot();
		notifySubscribers(listeners);
	}
	const conflict = () => ({
		status: "conflict" as const,
		revision: state.graph.revision,
	});
	function land(next: Version, description: string): EditResult {
		version = next;
		revision++;
		confirmed = project(version);
		pending = undefined;
		const result = {
			status: "committed" as const,
			revision,
			description,
			affected: [],
		};
		publish();
		return result;
	}
	function plan(edit: GraphEdit) {
		if (
			!canEdit(state) ||
			edit.graphId !== state.graph.graphId ||
			edit.baseRevision !== revision
		)
			return conflict();
		const [command] = edit.commands;
		if (
			command?.kind !== "setExpression" ||
			!state.graph.nodes.some((n) => n.id === command.nodeId)
		)
			return { status: "rejected" as const, message: "Unknown step." };
		const { nodeId, expression } = command;
		return {
			status: "ready" as const,
			nodeId,
			source: version.source
				.split("\n")
				.map((line) =>
					line.startsWith(nodeId + " = ") ? nodeId + " = " + expression : line,
				)
				.join("\n"),
		};
	}
	async function restore(action: "undo" | "redo"): Promise<EditResult> {
		if (!canEdit(state)) return conflict();
		const [from, to] = action === "undo" ? [past, future] : [future, past];
		const target = from.pop();
		if (!target) return { status: "unchanged" };
		to.push(version);
		return land(target, action);
	}
	const session: SessionCore = {
		read: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async discover(request) {
			return connection === "open" &&
				request.graphId === state.graph.graphId &&
				request.revision === revision
				? { kind: "components", components: [] }
				: { kind: "conflict" };
		},
		async preview(edit) {
			const planned = plan(edit);
			return planned.status === "ready"
				? {
						status: "ready",
						description: "Edit step",
						affected: [planned.nodeId],
					}
				: planned;
		},
		async commit(edit) {
			const planned = plan(edit);
			if (planned.status !== "ready") return planned;
			const { nodeId, source } = planned;
			const evaluated = gate ?? Promise.resolve(true);
			gate = undefined;
			pending = { kind: "edit", nodeId };
			publish();
			const passed = await evaluated;
			if (connection !== "open") return conflict();
			past.push(version);
			future.length = 0;
			return land({ source, failed: passed ? [] : [nodeId] }, "Edit step");
		},
		undo: () => restore("undo"),
		redo: () => restore("redo"),
		close() {
			connection = "closed";
			pending = undefined;
			listeners.clear();
			if (state.connection === "open") state = snapshot();
		},
	};
	let count = 2;
	const edit = (nodeId: string): GraphEdit => ({
		graphId: state.graph.graphId,
		baseRevision: state.graph.revision,
		commands: [{ kind: "setExpression", nodeId, expression: String(++count) }],
	});
	return {
		session,
		failedEvaluation: "commits" as const,
		edit: () => edit("a"),
		refused: () => edit("absent"),
		hold() {
			let settle!: (passed: boolean) => void;
			gate = new Promise((resolve) => {
				settle = resolve;
			});
			return { release: () => settle(true), fail: () => settle(false) };
		},
	};
}

readingContract("Lenient", () => lenient().session);
editingContract("Lenient", lenient);
