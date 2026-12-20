import { expect, it, vi } from "vitest";
import {
	type OutputResult,
	resultFor,
	tablePreview,
	WorkflowSession,
	type WorkflowSnapshot,
} from "./index";

const output = { nodeId: "items", portId: "first" };
const second = { ...output, portId: "second" };
function document(source: string): WorkflowSnapshot {
	return { source, steps: [], logs: [] };
}
function setup(execution = true) {
	const results = vi.fn((snapshot: WorkflowSnapshot): OutputResult[] => [
		{ output, preview: { kind: "scalar", value: snapshot.source } },
		{
			output: second,
			preview: tablePreview(
				[{ id: "count", label: "Count" }],
				[{ id: "r", cells: [2] }],
			),
		},
	]);
	const evaluate = vi.fn(async (source: string) => document(source));
	const session = new WorkflowSession(document("start"), {
		graph: () => ({
			graphId: "sample",
			capabilities: { source: true, execution, history: true },
			nodes: [
				{
					id: "items",
					name: "items",
					inputs: [],
					outputs: [
						{ id: "first", type: "text" },
						{ id: "second", type: "table" },
					],
				},
			],
		}),
		results,
		evaluate,
		close() {},
	});
	return { session, results, evaluate };
}
it("only returns applied results matching the graph, revision and output", async () => {
	const { session, results, evaluate } = setup();
	const first = session.readResults();
	const graph = session.readGraph();
	if (!graph || !first) throw Error("Expected results");
	expect(resultFor(graph, first, output)).toEqual({
		kind: "scalar",
		value: "start",
	});
	expect(resultFor(graph, first, second)?.kind).toBe("table");
	expect(
		resultFor({ ...graph, graphId: "elsewhere" }, first, output),
	).toBeUndefined();
	expect(
		resultFor(graph, first, { ...output, nodeId: "other" }),
	).toBeUndefined();
	expect(session.readResults()).toBe(first);
	expect(results).toHaveBeenCalledTimes(1);
	expect(evaluate).not.toHaveBeenCalled();
	const editing = session.edit("after");
	expect(session.readResults()).toBeUndefined();
	await editing;
	expect(session.readResults()).toBeUndefined();
	session.apply();
	const updated = session.readGraph();
	if (!updated) throw Error("Expected graph");
	expect(resultFor(updated, first, output)).toBeUndefined();
	expect(resultFor(updated, session.readResults(), output)).toEqual({
		kind: "scalar",
		value: "after",
	});
	session.undo();
	expect(session.readResults()?.revision).toBeGreaterThan(updated.revision);
	expect(session.readResults()?.outputs).toEqual(first.outputs);
	session.redo();
	expect(session.readResults()?.revision).toBe(session.read().revision);
	expect(evaluate).toHaveBeenCalledTimes(1);
	session.close();
	expect(session.readResults()).toBeUndefined();
});
it("keeps results detached from mutable adapter data without freezing it", () => {
	const { session, results } = setup();
	const batch = session.readResults();
	const original = results.mock.results[0]?.value;
	if (!batch || !original) throw Error("Expected results");
	const text = JSON.stringify(batch);
	const table = original[1]?.preview;
	if (table?.kind !== "table") throw Error("Expected table");
	expect(Reflect.set(table.rows[0]?.cells ?? [], "0", 42)).toBe(true);
	original.pop();
	expect(JSON.stringify(session.readResults())).toBe(text);
	const snapshot = batch.outputs[1]?.preview;
	if (snapshot?.kind !== "table") throw Error("Expected table");
	expect(Object.isFrozen(snapshot.rows[0]?.cells)).toBe(true);
	expect(Object.isFrozen(snapshot.profiles[0])).toBe(true);
	expect(Object.isFrozen(batch.outputs[0]?.output)).toBe(true);
});
it("does not invoke a projection without execution or cache invalid output references", () => {
	const disabled = setup(false);
	expect(disabled.session.readResults()).toBeUndefined();
	expect(disabled.results).not.toHaveBeenCalled();
	const { session, results } = setup();
	const entry: OutputResult = { output, preview: { kind: "scalar", value: 1 } };
	results
		.mockReturnValueOnce([entry, entry])
		.mockReturnValueOnce([{ ...entry, output: { ...output, portId: "bad" } }]);
	expect(() => session.readResults()).toThrow(/duplicate/);
	expect(() => session.readResults()).toThrow(/Unknown/);
	expect(session.readResults()?.outputs).toHaveLength(2);
});
