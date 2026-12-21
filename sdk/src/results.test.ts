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

it("rejects unsafe render values on valid ports without caching the failed projection", () => {
	const { session, results } = setup();
	const table = tablePreview(
		[{ id: "n", label: "N" }],
		[{ id: "r", cells: [1] }],
	);
	for (const preview of [
		{ kind: "scalar", value: {} },
		{ ...table, columns: [{ id: "n", label: {} }] },
		{ ...table, rows: [{ id: "r", cells: [{}] }] },
		{ ...table, profiles: [{ ...table.profiles[0], mean: {} }] },
		{ ...table, rowCount: NaN },
		{ ...table, kind: "invalid" },
	]) {
		results.mockReturnValueOnce([
			{ output, preview } as unknown as OutputResult,
		]);
		expect(() => session.readResults()).toThrow(/Invalid result/);
	}
	expect(session.readResults()?.outputs).toHaveLength(2);
});

it("rejects non-array batches and duplicate table keys, then recovers at the same revision", () => {
	const { session, results } = setup();
	const column = { id: "n", label: "N" };
	const row = { id: "r", cells: [1] };
	results.mockReturnValueOnce({} as OutputResult[]);
	expect(() => session.readResults()).toThrow(/Invalid result batch/);
	for (const preview of [
		tablePreview([column, column], [{ id: "r", cells: [1, 2] }]),
		tablePreview([column], [row, row]),
	]) {
		results.mockReturnValueOnce([{ output: second, preview }]);
		expect(() => session.readResults()).toThrow(/Invalid result preview/);
	}
	expect(session.readResults()?.outputs).toHaveLength(2);
	expect(results).toHaveBeenCalledTimes(4);
});

it("rejects impossible profile counts and retries against the same full row count", () => {
	const { session, results } = setup();
	const table = tablePreview(
		[{ id: "n", label: "N" }],
		[
			{ id: "1", cells: [1] },
			{ id: "2", cells: [null] },
		],
	);
	const profile = table.profiles[0];
	if (!profile) throw Error("Missing profile");
	// Counts describe the full table even if the adapter returns a partial preview.
	const partial = { ...table, rows: table.rows.slice(0, 1) };
	for (const counts of [
		{ missing: 3, distinct: 0 },
		{ missing: 1, distinct: 2 },
	]) {
		results.mockReturnValueOnce([
			{
				output: second,
				preview: { ...partial, profiles: [{ ...profile, ...counts }] },
			},
		]);
		expect(() => session.readResults()).toThrow(/Invalid result preview/);
	}
	results.mockReturnValueOnce([{ output: second, preview: partial }]);
	const recovered = session.readResults();
	expect(recovered?.outputs[0]?.preview).toEqual(partial);
	expect(recovered?.revision).toBe(0);
	expect(session.readResults()).toBe(recovered);
	expect(results).toHaveBeenCalledTimes(3);
});
it("previews non-finite cells without losing sibling results", () => {
	const { session, results } = setup();
	const cells = [NaN, Infinity, -Infinity, "Infinity", null, 0];
	const preview = tablePreview(
		[{ id: "x", label: "X" }],
		cells.map((value, i) => ({ id: String(i), cells: [value] })),
	);
	results.mockReturnValue([
		{ output, preview: { kind: "scalar", value: "ok" } },
		{ output: second, preview },
	]);
	const batch = session.readResults();
	expect(batch?.outputs).toHaveLength(2);
	expect(preview.rows.map((row) => row.cells[0])).toEqual([
		"NaN",
		"Infinity",
		"-Infinity",
		"Infinity",
		null,
		0,
	]);
	expect(preview.profiles[0]).toMatchObject({
		missing: 1,
		distinct: 4,
		mean: null,
	});
	expect(cells[0]).toBeNaN();
});
