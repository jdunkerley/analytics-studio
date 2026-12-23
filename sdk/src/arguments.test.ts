import { expect, it } from "vitest";
import { bindArgument, missingArguments, startCall } from "./arguments";

const op = {
	name: "zip",
	arguments: [
		{ label: "right", editor: "feed" as const, choices: ["tail"] },
		{ label: "prefix", optional: true, choices: [], editor: "text" as const },
	],
	defaults: ["", ""],
};
it("stages a uniquely named call without filling a required feed or running", () => {
	const call = startCall(op, ["zip"]);
	expect(call.name).toBe("zip2");
	expect(missingArguments(op, call.values)).toEqual(["right"]);
	expect(() => bindArgument(op, call.values, 0, "wrong")).toThrow();
	const values = bindArgument(op, call.values, 0, "tail");
	expect(missingArguments(op, values)).toEqual([]);
	expect(bindArgument(op, values, 1, '""')).toEqual(["tail", '""']);
	expect(values).toEqual(["tail", ""]);
});

it("does not choose the first compatible producer for a new card", () => {
	expect(startCall({ ...op, defaults: ["tail", ""] }, []).values).toEqual([
		"",
		"",
	]);
});

it("requires a deliberate choice even with a suggested connection", () =>
	expect(
		startCall(
			{
				name: "filter",
				arguments: [
					{ label: "minimum", choices: ["n"], literal: true, feeds: ["n"] },
				],
				defaults: ["n"],
			},
			[],
		).values,
	).toEqual([""]));

import { argumentTargets, feedPort, refreshFeed } from "./arguments";

it("retains the same output on rename and previews incompatible drops", () => {
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { history: true, execution: true, source: true },
		nodes: ["tail", "count"].map((name) => ({
			id: name,
			name,
			inputs: [],
			outputs: [{ id: "result", type: name === "tail" ? "Table" : "Integer" }],
		})),
	};
	const mixed = {
		label: "right",
		editor: "expression" as const,
		choices: ["tail"],
		feeds: ["tail"],
	};
	const sig = { ...op, arguments: [mixed] };
	expect(bindArgument(sig, [""], 0, " tail ")).toEqual(["tail"]);
	expect(bindArgument(sig, [""], 0, '" tail "')).toEqual(['" tail "']);
	expect(bindArgument(sig, [""], 0, " tail + 1 ")).toEqual([" tail + 1 "]);
	const port = feedPort(graph, op.arguments[0], "tail");
	expect(feedPort(graph, mixed, " tail ")).toEqual(port);
	expect(feedPort(graph, mixed, '" tail "')).toBeUndefined();
	expect(port).toEqual({ nodeId: "tail", portId: "result" });
	expect(
		refreshFeed(
			{ ...graph, nodes: graph.nodes.map((n) => ({ ...n, name: "renamed" })) },
			{ label: "right", editor: "feed", choices: ["renamed"] },
			port,
			"tail",
		),
	).toBe("renamed");
	const same = argumentTargets(graph, { nodeId: "tail", portId: "result" }, [
		{ id: "zip", name: "zip", op, values: ["tail", ""] },
	]);
	expect(same[0]?.preview.status).toBe("unchanged");
	const targets = argumentTargets(
		graph,
		{ nodeId: "count", portId: "result" },
		[{ id: "zip", name: "zip", op }],
	);
	expect(targets[0]?.preview).toMatchObject({
		status: "rejected",
		message: expect.stringContaining("right"),
	});
});

it("clears a missing feed even without an output reference", () =>
	expect(
		refreshFeed(
			{
				graphId: "g",
				revision: 2,
				nodes: [],
				capabilities: { history: true, execution: true, source: true },
			},
			op.arguments[0],
			undefined,
			"deleted",
		),
	).toBe(""));
