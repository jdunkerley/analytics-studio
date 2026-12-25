import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import {
	bikeCompletions,
	bikeOperations,
	describeBikeComponents,
} from "./bike-operations";
import { parseBikeSource } from "./bike-source";
import { bikeSteps } from "./bike-steps";

it("checks names, arity and safe literals before adding a number", () => {
	const number = bikeOperations({ source: "", steps: [], logs: [] }).find(
		(op) => op.label === "Number",
	);
	if (!number) throw new Error("Missing number");
	for (const values of [[], ["1", "2"], ["9007199254740992"], ["-1"], [""]])
		expect(() => number.append("n", values)).toThrow();
	expect(() => number.append("invalid name", ["200"])).toThrow();
	expect(number.append("n", ["0200"])).toBe("n = 0200");
});
it("limits number slots and offers only compatible continuations", () => {
	const sample = evaluateBikeTrips(200);
	const first = {
		id: "minimum",
		name: "minimum",
		editableValue: true,
		expression: "200",
		result: { kind: "scalar" as const, value: 200 },
	};
	const stations = sample.steps[0];
	if (!stations) throw new Error("Missing table");
	const options = bikeOperations({
		...sample,
		source: sample.source.split("\n").slice(0, 2).join("\n") + "\nhigher = 300",
		steps: [
			stations,
			first,
			{
				...first,
				id: "alternate",
				name: "higher",
				expression: "300",
				result: { kind: "scalar", value: 300 },
			},
		],
	});
	expect(options.map((op) => [op.label, op.producer])).toEqual([
		["Filter", "stations"],
		["Sum", "stations"],
	]);
	const filter = options[0];
	if (!filter) throw new Error("Missing filter");
	expect(() => filter.append("minimum", ["Trips", "higher"])).toThrow();
	expect(() => filter.append("busy", ["Trips", "stations"])).toThrow();
	expect(
		parseBikeSource(filter.append("busy", ["Trips", "higher"])).minimum,
	).toBe(300);
	expect(bikeOperations(sample).map((o) => o.producer)).toEqual([
		"busy",
		"stations",
	]);
});
/** A document without results, which completions do not read. */
function parsed(source: string) {
	const steps = bikeSteps(parseBikeSource(source)).map((s) => ({
		...s,
		result: { kind: "scalar" as const, value: 0 },
	}));
	return { source, steps, logs: [] };
}
it("completes Code with the steps that fit the selection", () => {
	const table = 'stations = sample("Bike trips")';
	const source = table + "\r\nminimum = 200";
	const offered = (from: number, to = from, numeric = true) =>
		bikeCompletions(parsed(source), { from, to }, numeric);
	const filter = {
		label: "Filter · from stations",
		append: '\r\nbusy = stations.filter(column="Trips", at_least=minimum)',
	};
	const sum = {
		label: "Sum · from stations",
		append: '\r\ntotal = sum(stations, column="Trips")',
	};
	// Outside every expression all of them fit.
	expect(offered(0)).toEqual([
		{ label: "Number", append: "\r\nhigher = 200" },
		filter,
		sum,
	]);
	const inside = source.indexOf("sample");
	expect(offered(inside, table.length)).toEqual([filter, sum]);
	expect(offered(source.length)).toEqual([]);
	expect(offered(0, 0, false).map((c) => c.label)).toEqual(["Number"]);
});
it("completes nothing that would not go to the end of Code", () => {
	// The table has to come before the sum that waits for it.
	const source = 'total = sum(missing(), column="Trips")';
	expect(bikeOperations(parsed(source)).map((o) => o.label)).toContain(
		"Bike trips",
	);
	expect(
		bikeCompletions(parsed(source), { from: 0, to: 0 }, true).map(
			(c) => c.label,
		),
	).not.toContain("Bike trips");
});
it("lists steps that extend a card beside sources, and names that card", () => {
	const sample = evaluateBikeTrips(200);
	const offered = (numeric: boolean) =>
		describeBikeComponents(
			{ ...sample, steps: sample.steps.slice(0, 1) },
			{ kind: "source" },
			numeric,
		).map((c) => [c.label, c.producer]);
	const stations = { nodeId: "stations", portId: "result" };
	expect(offered(true)).toEqual([
		["Number", undefined],
		["Filter", stations],
		["Sum", stations],
	]);
	expect(offered(false)).toEqual([["Number", undefined]]);
});
it("offers a filter only on a wire that it fits on", () => {
	const source =
		'stations = sample("Bike trips")\ntotal = sum(stations, column="Trips")';
	const steps = bikeSteps(parseBikeSource(source)).map((s) => ({
		...s,
		result: { kind: "scalar" as const, value: 0 },
	}));
	const offered = (portId: string, numeric = true) =>
		describeBikeComponents(
			{ source, steps, logs: [] },
			{ kind: "insert", target: { nodeId: "total", portId } },
			numeric,
		);
	expect(offered("table")).toMatchObject([
		{ key: "bike.filter", label: "Insert filter", defaults: ["200"] },
	]);
	expect(offered("other")).toEqual([]);
	expect(offered("table", false)).toEqual([]);
	expect(
		describeBikeComponents(
			evaluateBikeTrips(200),
			{ kind: "insert", target: { nodeId: "total", portId: "table" } },
			true,
		),
	).toEqual([]);
});
it("cannot remove a connected input and substitute a sample", () => {
	expect(() => parseBikeSource("", true)).toThrow(/connected input/);
});
