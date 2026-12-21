import { bikeInput } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { readBikeProject, serializeBike } from "./bike-project";
import { declarations } from "./bike-source";

const source = declarations
	.join("\r\n")
	.replaceAll("minimum", "cutoff")
	.replace("200", "0160 # note");
it.each([
	["higher", { stepId: "alternate" }],
	["0212", { literal: "0212" }],
] as const)("round trips a reconnected threshold %s", (token, binding) => {
	const changed = source
		.replace("busy =", "higher = 300\r\nbusy =")
		.replace("at_least=cutoff", `at_least=${token}`);
	const text = serializeBike(
		changed,
		{ external: false, table: bikeInput() },
		false,
	);
	expect(JSON.parse(text).steps[3].bindings).toEqual([
		{ argument: "table", kind: "table", stepId: "stations" },
		{ argument: "at_least", kind: "scalar", ...binding },
	]);
	expect(readBikeProject(text).source).toBe(changed);
});
const file = serializeBike(
	source,
	{ table: bikeInput(), external: false },
	false,
);
it.each([false, true])(
	"rejects a changed input declaration on save (include data: %s)",
	(include) => {
		const table = bikeInput();
		expect(() =>
			serializeBike(source, { table, external: true }, include),
		).toThrow(/connected input/);
		expect(() =>
			serializeBike(
				source.replace('sample("Bike trips")', 'input("Stations")'),
				{ table, external: false },
				include,
			),
		).toThrow(/connected input/);
	},
);
it("preserves exact source, identities and bindings without results", () => {
	const doc = JSON.parse(file);
	expect(doc.steps[2]).toEqual({
		id: "busy",
		name: "busy",
		bindings: [
			{ argument: "table", kind: "table", stepId: "stations" },
			{ argument: "at_least", kind: "scalar", stepId: "minimum" },
		],
	});
	expect(Object.keys(doc).sort()).toEqual([
		"adapter",
		"input",
		"source",
		"steps",
		"version",
	]);
	expect(readBikeProject(file).source).toBe(source);
	expect(readBikeProject(file).resolve()).toEqual(bikeInput());
});
it("rejects unsupported versions, forged metadata, extra fields and swapped sample data", () => {
	const doc = JSON.parse(file);
	for (const bad of [
		{ version: 2 },
		{ version: 3 },
		{ adapter: "unknown" },
		{ source: "broken" },
		{ input: "external" },
		{ rows: [] },
		{ path: "x" },
		{ steps: doc.steps.slice(1) },
	]) {
		expect(() => readBikeProject(JSON.stringify({ ...doc, ...bad }))).toThrow();
	}
	for (const bad of [
		file.replace('"stepId": "minimum"', '"stepId": "stations"'),
		file.replace('"id": "busy"', '"id": "copy"'),
		"{}",
		"null",
		"{",
	])
		expect(() => readBikeProject(bad)).toThrow();
});
it("validates every reconnected row before opening", () => {
	const doc = readBikeProject(
		serializeBike(
			source.replace('sample("Bike trips")', 'input("Stations")'),
			{ table: bikeInput(), external: true },
			false,
		),
	);
	expect(() => doc.resolve()).toThrow(/Reconnect/);
	for (const bad of [
		'[["x",0],["y","2"]]',
		'[["a",1e999]]',
		"[[1,2]]",
		'[["a",0,1]]',
		JSON.stringify(Array(5001).fill(["a", 0])),
	])
		expect(() => doc.resolve(bad)).toThrow();
	expect(doc.resolve('[["a",0],["b",null]]').rows.map((r) => r.cells)).toEqual([
		["a", 0],
		["b", null],
	]);
});
it.each([
	"",
	declarations.slice(0, 1).join(""),
	declarations.slice(0, 2).join("\n"),
	source
		.replace("cutoff = 0160 # note", "")
		.replace("at_least=cutoff", "at_least=200"),
])("round trips partial and literal workflows %s", (text) => {
	const saved = serializeBike(
		text,
		{ external: false, table: bikeInput() },
		false,
	);
	expect(JSON.parse(saved).version).toBe(2);
	expect(JSON.parse(file).version).toBe(1);
	expect(readBikeProject(saved).source).toBe(text);
	expect(() =>
		readBikeProject(JSON.stringify({ ...JSON.parse(saved), version: 1 })),
	).toThrow();
});
it("reopens the branch bindings and rejects a swapped or downlevel branch", () => {
	const fork = source + '\r\nallTrips = sum(stations, column="Trips")';
	const text = serializeBike(
		fork,
		{ table: bikeInput(), external: false },
		false,
	);
	const doc = JSON.parse(text);
	expect(doc.version).toBe(3);
	expect(readBikeProject(text).source).toBe(fork);
	expect(() =>
		readBikeProject(JSON.stringify({ ...doc, version: 1 })),
	).toThrow();
	doc.steps.at(-1).bindings[0].stepId = "busy";
	expect(() => readBikeProject(JSON.stringify(doc))).toThrow();
});

it("keeps old comments inert and round trips explicit deletion metadata", () => {
	const sample = { table: bikeInput(), external: false };
	const old = "minimum = 200 # @bike:alternate\n# @bike:external";
	const file = serializeBike(old, sample, false);
	expect(JSON.parse(file).steps[0].id).toBe("minimum");
	expect(readBikeProject(file).source).toBe(old);
	const gap = 'amount:alternate = 400\ntotal = sum(missing(), column="Trips")';
	const saved = serializeBike(gap, sample, false);
	expect(JSON.parse(saved).version).toBe(6);
	expect(readBikeProject(saved).source).toBe(gap);
});

it("recognizes a detached external directive with whitespace and a comment", () => {
	const text = "  @bike:external  # keep the imported dataset\nminimum = 200";
	const file = serializeBike(
		text,
		{ table: bikeInput(), external: true },
		false,
	);
	expect(JSON.parse(file).version).toBe(6);
	expect(readBikeProject(file).missingInput).toBe("Stations");
});
