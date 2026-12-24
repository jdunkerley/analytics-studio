import { expect, it } from "vitest";
import { exampleClient } from "./example";
import {
	type GraphEdit,
	graphEdges,
	readOnlySession,
	resultFor,
	stepResults,
	type WorkflowSnapshot,
} from "./index";
import { readingContract } from "./session-contract";

const example = await exampleClient.readWorkflow();
const open = (snapshot: WorkflowSnapshot = example) =>
	readOnlySession("example", snapshot);
const output = (nodeId: string) => ({ nodeId, portId: "result" });

it("projects a result for each step that is not blocked", () => {
	const [stations, total] = example.steps;
	if (!stations || !total) throw Error("Missing sample steps");
	expect(
		stepResults({ ...example, steps: [stations, { ...total, blocked: true }] }),
	).toEqual([{ output: output("stations"), preview: stations.result }]);
});

readingContract("Read-only", open);

it("projects steps, wires, Code and results from a snapshot", () => {
	const state = open().read();
	expect(state.capabilities).toEqual({
		code: "read",
		execution: true,
		history: false,
	});
	expect(graphEdges(state.graph)).toEqual([
		{
			source: output("stations"),
			target: { nodeId: "total", portId: "table" },
		},
	]);
	expect(state.graph.nodes.map((n) => [n.name, n.expression])).toEqual(
		example.steps.map((s) => [s.name, s.expression]),
	);
	expect(state.document).toEqual(example);
	expect(state.logs).toEqual(example.logs);
	expect(resultFor(state.graph, state.results, output("total"))).toEqual({
		kind: "scalar",
		value: 855,
	});
	expect(state.history).toEqual({
		position: 0,
		canUndo: false,
		canRedo: false,
	});
});
it("gives each kind of input its role and keeps literals", () => {
	const table = example.steps[0]?.result;
	if (!table) throw Error("Missing sample table");
	const { graph } = open({
		source: "",
		logs: [],
		steps: [
			{ id: "a", name: "a", expression: "a", result: table },
			{ id: "b", name: "b", expression: "b", result: table },
			{
				id: "c",
				name: "c",
				expression: "c",
				result: table,
				bindings: [
					{ argument: "left", kind: "table", stepId: "a" },
					{ argument: "right", kind: "table", stepId: "b" },
					{ argument: "limit", kind: "scalar", literal: "20" },
				],
			},
		],
	}).read();
	expect(
		graph.nodes[2]?.inputs.map(({ id, role, binding }) => [
			id,
			role,
			binding.kind,
		]),
	).toEqual([
		["left", "primary", "connection"],
		["right", "secondary", "connection"],
		["limit", "parameter", "literal"],
	]);
});
it("explains that edits and discovery are unavailable and has no history", async () => {
	const session = open();
	const { graphId, revision } = session.read().graph;
	const edit: GraphEdit = {
		graphId,
		baseRevision: revision,
		commands: [{ kind: "rename", nodeId: "total", name: "sum" }],
	};
	const message = "This project is read-only.";
	const before = session.read();
	expect(await session.preview(edit)).toEqual({ status: "rejected", message });
	expect(await session.commit(edit)).toEqual({ status: "rejected", message });
	const stale = { ...edit, baseRevision: revision + 1 };
	expect(await session.preview(stale)).toEqual({
		status: "conflict",
		revision,
	});
	expect(await session.commit(stale)).toEqual({ status: "conflict", revision });
	expect(await session.undo()).toEqual({ status: "unchanged" });
	expect(await session.redo()).toEqual({ status: "unchanged" });
	expect(
		await session.discover({ graphId, revision, context: { kind: "source" } }),
	).toEqual({ kind: "unavailable", message });
	expect(session.read()).toBe(before);
	session.close();
	const conflict = { status: "conflict", revision };
	expect(await session.commit(edit)).toEqual(conflict);
	expect(await session.undo()).toEqual(conflict);
});
it("omits malformed results instead of failing to open", () => {
	const [stations] = example.steps;
	if (!stations) throw Error("Missing sample step");
	const state = open({
		...example,
		steps: [{ ...stations, result: { kind: "scalar", value: Number.NaN } }],
	}).read();
	expect(state.results).toBeUndefined();
	expect(state.graph.nodes).toHaveLength(1);
});
it("refuses to open a snapshot whose wires do not resolve", () => {
	const [, total] = example.steps;
	if (!total) throw Error("Missing sample step");
	expect(() => open({ ...example, steps: [total] })).toThrow(
		"Expected an existing output on an earlier node.",
	);
});
it("keeps what it opened when the caller changes its snapshot afterwards", () => {
	const snapshot: WorkflowSnapshot = JSON.parse(JSON.stringify(example));
	const state = open(snapshot).read();
	const [stations] = snapshot.steps;
	if (stations?.result.kind !== "table") throw Error("Missing sample table");
	Object.assign(snapshot, { source: "changed" });
	Object.assign(stations, { name: "changed" });
	Object.assign(stations.result, { rowCount: 0 });
	(snapshot.steps as unknown[]).pop();
	(snapshot.logs as string[]).push("changed");
	expect(state.document).toEqual(example);
	expect(state.logs).toEqual(example.logs);
	// What the session shows cannot be changed through its state either.
	expect(Object.isFrozen(state.logs)).toBe(true);
	expect(Object.isFrozen(state.document?.steps[0]?.result)).toBe(true);
});
