import { expect, it } from "vitest";
import {
	canEdit,
	type EditResult,
	type GraphEdit,
	type SessionCore,
	type SessionState,
	type SourceDraft,
	type SourceDrafts,
	snapshotResults,
	stepGraph,
	type WorkflowSnapshot,
} from "./index";
import { immutableGraph } from "./session";
import {
	editingContract,
	expectFailure,
	expectKept,
	readingContract,
} from "./session-contract";
import { notifySubscribers } from "./subscribers";

/** The confirmed text, and the steps whose evaluation failed. */
interface Version {
	readonly source: string;
	readonly failed: readonly string[];
}

/** A backend that commits an edit even if its evaluation fails. None in this
 * repository does, so this one proves that half of the contract. Each line of its
 * text is a step such as `a = 1`, and one command sets an expression. Like Enso, it cannot abandon Code
 * that is already running. */
function lenient() {
	let version: Version = { source: "a = 1\nb = 2", failed: [] };
	const past: Version[] = [];
	const future: Version[] = [];
	let revision = 0;
	let connection: SessionState["connection"] = "open";
	let pending: SessionState["pending"];
	let gate: Promise<boolean> | undefined;
	// Code that is being evaluated, and text typed since or not yet submitted.
	let running: string | undefined;
	let typed: string | undefined;
	function evaluate() {
		const evaluated = gate ?? Promise.resolve(true);
		gate = undefined;
		return evaluated;
	}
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
			results: snapshotResults(graph, document),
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
	function draft(): SourceDraft | undefined {
		const source = typed ?? running;
		return source === undefined
			? undefined
			: {
					source,
					baseRevision: revision,
					status: running === undefined ? "editing" : "pending",
				};
	}
	const snapshot = (): SessionState => ({
		...confirmed,
		logs: [],
		capabilities: {
			code: "draft",
			execution: true,
			history: true,
			setExpression: true,
		},
		connection,
		draft: draft(),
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
	const source: SourceDrafts = {
		submitDelay: 0,
		change(text) {
			typed = text === (running ?? version.source) ? undefined : text;
			publish();
		},
		async submit() {
			if (connection !== "open" || running !== undefined) return conflict();
			if (typed === undefined) return { status: "unchanged" };
			const text = typed;
			const evaluated = evaluate();
			running = text;
			typed = undefined;
			publish();
			const passed = await evaluated;
			if (connection !== "open") return conflict();
			running = undefined;
			const known = version.source.split("\n");
			const changed = text.split("\n").filter((line) => !known.includes(line));
			const failed = changed.map((line) => line.split(" = ")[0] ?? "");
			past.push(version);
			future.length = 0;
			return land({ source: text, failed: passed ? [] : failed }, "Edit Code");
		},
		discard() {
			typed = undefined;
			publish();
		},
	};
	const session: SessionCore = {
		source,
		read: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async discover(request) {
			if (
				!canEdit(state) ||
				request.graphId !== state.graph.graphId ||
				request.revision !== revision
			)
				return { kind: "conflict" };
			return ["source", "append"].includes(request.context.kind)
				? { kind: "components", components: [] }
				: { kind: "unavailable", message: "Expressions only." };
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
			const evaluated = evaluate();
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
		code: (): [string, string] => ["a = 1\nb = 8", "a = 1\nb = 9"],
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

it("treats absent and empty diagnostics alike after a refused write", () => {
	const state = lenient().session.read();
	const none = { ...state, diagnostics: undefined };
	const empty = { ...state, diagnostics: [] };
	expect(() => expectKept(empty, none)).not.toThrow();
	expect(() => expectKept(none, empty)).not.toThrow();
	const failed = [{ nodeId: "a", message: "Failed." }];
	expect(() => expectKept({ ...state, diagnostics: failed }, none)).toThrow();
});
it("accepts kept results that are listed in another order", async () => {
	const { session, hold } = lenient();
	const before = session.read();
	const { fail } = hold();
	session.source?.change("b = 2\na = 1\nc = 3");
	const landed = session.source?.submit();
	fail();
	await landed;
	expect(session.read().diagnostics?.map((d) => d.nodeId)).toEqual(["c"]);
	expect(() => expectFailure(session, before)).not.toThrow();
});
it("notices a backend that drops the results a failure does not affect", async () => {
	const { session, edit, hold } = lenient();
	const before = session.read();
	const { fail } = hold();
	const write = session.commit(edit());
	fail();
	await write;
	const after = session.read();
	const { graph, results } = after;
	if (!results) throw Error("Expected results.");
	const check = (state: SessionState) =>
		expectFailure({ ...session, read: () => state }, before);
	expect(() => check(after)).not.toThrow();
	const dropped = { ...results, outputs: [] };
	expect(() => check({ ...after, results: dropped })).toThrow();
	expect(() => check({ ...after, results: undefined })).toThrow();
	// Refreshed controls do not excuse it. They change a card but not its work.
	const nodes = graph.nodes.map((node) => ({ ...node, label: "Refreshed" }));
	expect(() =>
		check({ ...after, graph: { ...graph, nodes }, results: dropped }),
	).toThrow();
});
