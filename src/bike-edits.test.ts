import type { GraphCommand, WorkflowSnapshot } from "@analytics-studio/sdk";
import { argumentTargets, WorkflowSession } from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { planBikeEdit } from "./bike-edits";
import { bikeGraph } from "./bike-graph";
import { declarations, parseBikeSource } from "./bike-source";
import { bikeSteps } from "./bike-steps";

const source = declarations.join("\r\n") + " # keep busy";
const example = evaluateBikeTrips(200);
const table = example.steps[0]?.result;
function snapshot(text: string): WorkflowSnapshot {
	if (!table) throw Error("Missing sample");
	return {
		source: text,
		logs: [],
		steps: bikeSteps(parseBikeSource(text)).map((step) => ({
			...step,
			result:
				step.result.kind === "table" ? table : { kind: "scalar", value: 0 },
		})),
	};
}
const result = (nodeId: string) => ({ nodeId, portId: "result" });
const input = (nodeId: string, portId = "table") => ({ nodeId, portId });
const createSum: GraphCommand = {
	kind: "create",
	operationId: "bike.sum",
	producer: result("stations"),
	name: "raw",
	values: ["Trips"],
};
function plan(text: string, ...commands: GraphCommand[]) {
	return planBikeEdit(snapshot(text), commands, true).source;
}
it("previews a batch without executing and commits one undoable source preserving comments and CRLF", async () => {
	let runs = 0;
	const session = new WorkflowSession(snapshot(source), {
		graph: (s) => bikeGraph("bike", s),
		planGraphEdit: (s, c) => planBikeEdit(s, c, true),
		async evaluate(text) {
			runs++;
			return snapshot(text);
		},
		close() {},
	});
	const commands: GraphCommand[] = [
		{ kind: "rename", nodeId: "stations", name: "allStations" },
		{ kind: "setValue", nodeId: "minimum", value: "0123" },
		createSum,
		{ kind: "swapInputs", first: input("total"), second: input("secondTotal") },
		{
			kind: "setInput",
			target: input("busy", "at_least"),
			binding: { kind: "literal", value: 155 },
		},
	];
	const request = { graphId: "bike", baseRevision: 0, commands };
	expect(session.previewGraphEdit(request).status).toBe("ready");
	expect(runs).toBe(0);
	expect(session.read().source).toBe(source);
	expect((await session.commitGraphEdit(request)).status).toBe("committed");
	expect(runs).toBe(1);
	const expected = [
		'allStations = sample("Bike trips")',
		"minimum = 0123",
		'busy = allStations.filter(column="Trips", at_least=155)',
		'total = sum(allStations, column="Trips") # keep busy',
		'raw = sum(busy, column="Trips")',
	].join("\r\n");
	expect(session.read().source).toBe(expected);
	session.undo();
	expect(session.read().source).toBe(source);
	session.redo();
	expect(session.read().source).toBe(expected);
	session.close();
});
it("creates a chain from scratch and resolves input references after each rewrite", () => {
	const text = plan(
		"",
		{ kind: "create", operationId: "bike.trips", name: "trips", values: [] },
		createSum,
		{
			kind: "insert",
			operationId: "bike.filter",
			target: input("total"),
			values: ["180"],
		},
		{
			kind: "setExpression",
			nodeId: "busy",
			expression: 'trips.filter(column="Trips", at_least=170)',
		},
	);
	expect(text).toContain('raw = sum(busy, column="Trips")');
	expect(text).toContain("at_least=170");
	const raw = plan(text, {
		kind: "setInput",
		target: input("total"),
		binding: { kind: "connection", source: result("stations") },
	});
	expect(raw).toContain('raw = sum(trips, column="Trips")');
	expect(plan(text, { kind: "bypass", nodeIds: ["busy"] })).toBe(
		'trips = sample("Bike trips")\nraw = sum(trips, column="Trips")',
	);
});
it("rejects invalid ports, types, cycles, missing inputs and unsupported operations before evaluation", () => {
	const doc = snapshot(source);
	const invalid: GraphCommand[] = [
		{ ...createSum, producer: input("stations") },
		{
			kind: "setInput",
			target: input("busy"),
			binding: { kind: "connection", source: result("busy") },
		},
		{
			kind: "setInput",
			target: input("total"),
			binding: { kind: "connection", source: result("minimum") },
		},
		{ kind: "setInput", target: input("total"), binding: { kind: "unbound" } },
		{
			kind: "setInput",
			target: input("total", "missing"),
			binding: { kind: "connection", source: result("stations") },
		},
		{ kind: "delete", nodeIds: ["absent"] },
		{ kind: "setValue", nodeId: "minimum", value: true },
		// There is a table already, so this one is not offered.
		{ kind: "create", operationId: "bike.trips", name: "more", values: [] },
	];
	const reasons = [
		/Unknown output/,
		/cycle/,
		/Choose a table/,
		/requires a value/,
		/Input unavailable/,
		/Unknown step/,
		/safe integer/,
		/Operation unavailable/,
	];
	for (const [i, cmd] of invalid.entries())
		expect(() =>
			planBikeEdit(
				doc,
				[{ kind: "rename", nodeId: "minimum", name: "limit" }, cmd],
				true,
			),
		).toThrow(reasons[i]);
	expect(doc.source).toBe(source);
	expect(() => planBikeEdit(doc, [createSum], false)).toThrow(/numeric Trips/);
	expect(() =>
		planBikeEdit(
			doc,
			[
				{
					kind: "insert",
					operationId: "bike.filter",
					target: input("total"),
					values: ["100"],
				},
			],
			false,
		),
	).toThrow(/numeric Trips/);
});
it("rejects name transfers in preview and commit without evaluation or revision change", async () => {
	let runs = 0;
	const session = new WorkflowSession(snapshot(source), {
		graph: (s) => bikeGraph("bike", s),
		planGraphEdit: (s, c) => planBikeEdit(s, c, true),
		async evaluate(text) {
			runs++;
			return snapshot(text);
		},
		close() {},
	});
	const batches: GraphCommand[][] = [
		[
			{ kind: "rename", nodeId: "stations", name: "allStations" },
			{ kind: "rename", nodeId: "minimum", name: "stations" },
		],
		[
			{ kind: "rename", nodeId: "total", name: "first" },
			{ ...createSum, name: "total" },
		],
	];
	for (const commands of batches) {
		const edit = { graphId: "bike", baseRevision: 0, commands };
		const failure = {
			status: "rejected",
			message: "Confirm reused names in Code before applying this edit.",
		};
		expect(session.previewGraphEdit(edit)).toEqual(failure);
		expect(await session.commitGraphEdit(edit)).toEqual(failure);
	}
	expect(runs).toBe(0);
	expect(session.read().revision).toBe(0);
	session.close();
});
it("reports rewritten consumers and excludes unrelated declarations", () => {
	const doc = snapshot(source + '\r\nother = sum(busy, column="Trips")');
	expect(
		planBikeEdit(doc, [{ kind: "bypass", nodeIds: ["busy"] }], true).affected,
	).toEqual(["busy", "total", "secondTotal"]);
	expect(
		planBikeEdit(
			doc,
			[{ kind: "rename", nodeId: "stations", name: "allStations" }],
			true,
		).affected,
	).toEqual(["stations", "busy"]);
});
it("tracks whitespace and deliberate relocation without reporting offset shifts", () => {
	const doc = snapshot(source);
	const candidate = planBikeEdit(
		doc,
		[{ kind: "setExpression", nodeId: "minimum", expression: "200 " }],
		true,
	);
	expect(candidate.source).toContain("minimum = 200 \r\n");
	expect(candidate.affected).toEqual(["minimum"]);
	const text = [
		declarations[0],
		'busy = stations.filter(column="Trips", at_least=200)',
		'total = sum(stations, column="Trips")',
	].join("\n");
	const moved = planBikeEdit(
		snapshot(text),
		[
			{ kind: "bypass", nodeIds: ["busy"] },
			{
				kind: "create",
				operationId: "bike.filter",
				producer: result("stations"),
				name: "busy",
				values: ["Trips", "200"],
			},
		],
		true,
	);
	expect(moved.source.split("\n").at(-1)).toBe(text.split("\n")[1]);
	expect(moved.affected).toEqual(["busy"]);
});
it("distinguishes a missing output from a swap leaving an empty input", () => {
	expect(() =>
		plan(source, {
			kind: "setInput",
			target: input("total"),
			binding: { kind: "connection", source: result("missing") },
		}),
	).toThrow(/Unknown connection source/);
});
it("reports the filter moving past a comment even with identical declaration order", async () => {
	const text = [
		'stations = sample("Bike trips")',
		'busy = stations.filter(column="Trips", at_least=200)',
		"# keep this comment",
		'total = sum(busy, column="Trips")',
	].join("\r\n");
	const session = new WorkflowSession(snapshot(text), {
		graph: (s) => bikeGraph("bike", s),
		planGraphEdit: (s, c) => planBikeEdit(s, c, true),
		async evaluate(candidate) {
			return snapshot(candidate);
		},
		close() {},
	});
	const edit = {
		graphId: "bike",
		baseRevision: 0,
		commands: [
			{ kind: "bypass", nodeIds: ["busy"] },
			{
				kind: "insert",
				target: input("total"),
				operationId: "bike.filter",
				values: ["200"],
			},
		],
	} as const;
	expect(session.previewGraphEdit(edit)).toMatchObject({
		status: "ready",
		affected: ["busy"],
	});
	expect(await session.commitGraphEdit(edit)).toMatchObject({
		status: "committed",
		affected: ["busy"],
	});
	expect(session.read().source).toContain("# keep this comment\r\nbusy =");
	session.undo();
	expect(session.read().source).toBe(text);
	session.close();
});
it.each([true, false])(
	"checks the create producer before numeric availability (%s)",
	(numeric) => {
		expect(() =>
			planBikeEdit(
				snapshot(source),
				[{ ...createSum, producer: result("missing") }],
				numeric,
			),
		).toThrow(/Unknown connection source/);
	},
);
it.each(["\n", "\r", "\r\n"])(
	"keeps the blank line at a mixed-ending bypass splice after %j",
	(ending) => {
		const stations = 'stations = sample("Bike trips")';
		const busy = 'busy = stations.filter(column="Trips", at_least=200)';
		const total = 'total = sum(busy, column="Trips")';
		const text = stations + ending + busy + "\n\n" + total;
		const preserved = stations + ending + (ending === "\r" ? " " : "") + "\n";
		const bypass: GraphCommand = { kind: "bypass", nodeIds: ["busy"] };
		expect(plan(text, bypass)).toBe(
			preserved + 'total = sum(stations, column="Trips")',
		);
		const rebuilt = planBikeEdit(
			snapshot(text),
			[
				bypass,
				{
					kind: "insert",
					operationId: "bike.filter",
					target: input("total"),
					values: ["200"],
				},
			],
			true,
		);
		expect(rebuilt.source).toBe(preserved + busy + ending + total);
		expect(rebuilt.affected).toEqual(["busy"]);
	},
);

it("deletes producers without bypassing, restores the threshold default and repairs a missing table", () => {
	const deleted = plan(source, {
		kind: "delete",
		nodeIds: ["minimum", "stations"],
	});
	expect(deleted).toContain('missing().filter(column="Trips", at_least=200)');
	expect(
		bikeGraph("test", snapshot(deleted)).nodes[0]?.inputs[0]?.binding.kind,
	).toBe("missing");
	const restored = plan(
		deleted,
		{ kind: "create", operationId: "bike.trips", name: "fresh", values: [] },
		{
			kind: "setInput",
			target: input("busy"),
			binding: { kind: "connection", source: result("stations") },
		},
	);
	expect(restored).toContain("busy = fresh.filter");
	const noFilter = plan(restored, { kind: "delete", nodeIds: ["busy"] });
	expect(noFilter).toContain('sum(missing(), column="Trips") # keep busy');
});
it("preserves remaining slot identities and the external input on delete", () => {
	const text =
		source
			.replace('sample("Bike trips")', 'input("Stations")')
			.replace("minimum =", "old = 1\nminimum =") +
		'\nother = sum(stations, column="Trips")';
	const deleted = plan(text, {
		kind: "delete",
		nodeIds: ["minimum", "total", "stations"],
	});
	expect(parseBikeSource(deleted, true).steps.map((s) => s.id)).toEqual([
		"alternate",
		"busy",
		"secondTotal",
	]);
	expect(
		plan(deleted, {
			kind: "create",
			operationId: "bike.trips",
			name: "again",
			values: [],
		}),
	).toContain('again = input("Stations")');
});

it("keeps a Number and replacement Filter in scope for a disconnected Sum", () => {
	const repaired = plan(
		source,
		{ kind: "delete", nodeIds: ["busy"] },
		{
			kind: "create",
			operationId: "bike.number",
			name: "higher",
			values: ["300"],
		},
		{
			kind: "create",
			operationId: "bike.filter",
			producer: result("stations"),
			name: "newFilter",
			values: ["Trips", "higher"],
		},
		{
			kind: "setInput",
			target: input("total"),
			binding: { kind: "connection", source: result("busy") },
		},
	);
	expect(repaired).toContain(
		'higher = 300\r\nnewFilter = stations.filter(column="Trips", at_least=higher)\r\ntotal = sum(newFilter, column="Trips") # keep busy',
	);
});
it("requires a wire to the replacement table before bypass", () => {
	const disconnected = plan(
		source,
		{ kind: "delete", nodeIds: ["stations"] },
		{ kind: "create", operationId: "bike.trips", name: "fresh", values: [] },
	);
	const bypass: GraphCommand = { kind: "bypass", nodeIds: ["busy"] };
	expect(() => plan(disconnected, bypass)).toThrow(/compatible replacement/);
	expect(
		plan(
			disconnected,
			{
				kind: "setInput",
				target: input("busy"),
				binding: { kind: "connection", source: result("stations") },
			},
			bypass,
		),
	).toContain('total = sum(fresh, column="Trips")');
});

it.each(["100", "limit"])(
	"repairs an earlier Sum from a later Filter with threshold %s",
	(threshold) => {
		const text = plan(
			"",
			{ kind: "create", operationId: "bike.trips", name: "table", values: [] },
			createSum,
			{
				kind: "create",
				operationId: "bike.number",
				name: "limit",
				values: ["100"],
			},
			{ kind: "delete", nodeIds: ["stations"] },
			{ kind: "create", operationId: "bike.trips", name: "fresh", values: [] },
			{
				kind: "create",
				operationId: "bike.filter",
				name: "clean",
				producer: result("stations"),
				values: ["Trips", threshold],
			},
		);
		const fixed = plan(text, {
			kind: "setInput",
			target: input("total"),
			binding: { kind: "connection", source: result("busy") },
		});
		expect(fixed).toContain(
			'clean = fresh.filter(column="Trips", at_least=' +
				threshold +
				')\nraw = sum(clean, column="Trips")',
		);
	},
);
it("preserves Sum identities, comments and mixed line endings on repair", () => {
	const text = [
		'table = sample("Bike trips")',
		'a = sum(missing(), column="Trips") # first',
		"# note",
		'b = sum(table, column="Trips") # second',
		"limit = 100",
		'clean = table.filter(column="Trips", at_least=limit)',
	]
		.join("\r\n")
		.replace("first\r\n", "first\n");
	const fixed = plan(text, {
		kind: "setInput",
		target: input("total"),
		binding: { kind: "connection", source: result("busy") },
	});
	expect(
		parseBikeSource(fixed)
			.steps.slice(-2)
			.map((s) => s.name),
	).toEqual(["a", "b"]);
	expect(fixed).toContain('a = sum(clean, column="Trips") # first');
	expect(fixed).toContain('b = sum(table, column="Trips") # second');
	expect(fixed).toContain("# note");
	expect(fixed.match(/\r\n?|\n/g)).toEqual(text.match(/\r\n?|\n/g));
});
it("keeps a sample local when deleting its source with inactive external directives", () => {
	const text =
		"  @bike:external  # old marker\r\n" + source + "\r\n@bike:external";
	const deleted = plan(text, { kind: "delete", nodeIds: ["stations"] });
	expect(parseBikeSource(deleted, false).externalDirective).toBe(false);
	expect(deleted).toContain("# old marker");
	expect(
		plan(deleted, {
			kind: "create",
			operationId: "bike.trips",
			name: "fresh",
			values: [],
		}),
	).toContain('fresh = sample("Bike trips")');
});
it.each(['sample("Bike trips")', 'input("Stations")'])(
	"repairs a missing Filter from a later %s without moving its Sum ahead of it",
	(table) => {
		const text = [
			"limit = 120",
			'busy = missing().filter(column="Trips", at_least=limit) # filter',
			"# standalone",
			'total = sum(busy, column="Trips") # sum',
			"stations = " + table + " # source",
		].join("\r\n");
		const fixed = plan(text, {
			kind: "setInput",
			target: input("busy"),
			binding: { kind: "connection", source: result("stations") },
		});
		expect(fixed).toBe(
			[
				"limit = 120",
				"stations = " + table + " # source",
				"# standalone",
				'busy = stations.filter(column="Trips", at_least=limit) # filter',
				'total = sum(busy, column="Trips") # sum',
			].join("\r\n"),
		);
	},
);

it("configures Bike Number cards by identity with the original integer spelling", () => {
	const text = source.replace("minimum = 200", "minimum = 0200 # retain");
	const node = bikeGraph("bike", snapshot(text)).nodes.find(
		(n) => n.id === "minimum",
	);
	expect(node?.parameters).toMatchObject({
		key: "bike.number",
		defaults: ["0200"],
		arguments: [{ widget: "integer", label: "Value", literal: true }],
	});
	const change = (value: string): GraphCommand => ({
		kind: "configure",
		nodeId: "minimum",
		operationId: "bike.number",
		values: [value],
	});
	expect(plan(text, change("0016"))).toBe(text.replace("0200", "0016"));
	for (const value of ["", "-1", "1.5", "1e2", "9007199254740992"])
		expect(() => plan(text, change(value))).toThrow();
	const edit = change("3");
	if (edit.kind !== "configure") throw Error("Expected configure");
	expect(() => plan(text, { ...edit, nodeId: "total" })).toThrow();
	expect(() => plan(text, { ...edit, operationId: "bike.filter" })).toThrow();
	expect(() => plan(text, { ...edit, values: ["3", "4"] })).toThrow();
});

it("edits only the Bike Filter threshold from the shared card", () => {
	const text = source.replace("busy =", "higher = 300\r\nbusy =");
	const filter = (text: string) =>
		bikeGraph("bike", snapshot(text)).nodes.find((n) => n.id === "busy")
			?.parameters;
	expect(filter(text)).toMatchObject({
		key: "bike.filter",
		defaults: ["minimum"],
		arguments: [
			{
				label: "at_least",
				widget: "integer",
				literal: true,
				choices: ["minimum", "higher"],
			},
		],
	});
	const change = (value: string) => ({
		kind: "configure" as const,
		nodeId: "busy",
		operationId: "bike.filter",
		values: [value],
	});
	const graph = { ...bikeGraph("bike", snapshot(text)), revision: 1 };
	const descriptor = filter(text);
	if (!descriptor) throw Error("Missing filter");
	expect(
		argumentTargets(graph, result("minimum"), [
			{ id: "busy", name: "busy", op: descriptor, values: descriptor.defaults },
		]),
	).toEqual([]);
	const connected = plan(text, change("higher"));
	expect(connected).toBe(text.replace("at_least=minimum", "at_least=higher"));
	const literal = plan(connected, change("00160"));
	expect(literal).toBe(text.replace("at_least=minimum", "at_least=00160"));
	expect(filter(literal)?.defaults).toEqual(["00160"]);
	expect(plan(literal, change("minimum"))).toBe(text);
	for (const value of [
		"",
		"-1",
		"1.5",
		"9007199254740992",
		"stations",
		"total",
	])
		expect(() => plan(text, change(value))).toThrow();
	expect(() => plan(text, { ...change("0"), nodeId: "total" })).toThrow();
});
