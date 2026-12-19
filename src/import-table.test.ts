import { expect, it } from "vitest";
import { readBikeProject, serializeBike } from "./bike-project";
import {
	inputLimit,
	parseTable,
	projectLimit,
	workflowLimit,
} from "./import-table";

it("keeps long numeric-looking identifiers as text and accepts decimal forms", () => {
	const id = "1".repeat(40000) + "x";
	const table = parseTable("ID\tTrips\n" + id + "\t+.5\nB\t1.\nC\t-2.5e+1");
	expect(table.rows[0]?.cells[0]).toBe(id);
	expect(table.rows.map((r) => r.cells[1])).toEqual([0.5, 1, -25]);
});

it("reopens maximally escaped TSV with a full workflow budget", () => {
	const tsv = "\u0001\n" + "\u0001".repeat(inputLimit - 2);
	const input = { table: parseTable(tsv), external: true };
	const base = 'stations = input("Stations") #';
	const metadata = JSON.stringify(
		JSON.parse(serializeBike(base, input, false)),
	);
	const source = base + "x".repeat(workflowLimit - metadata.length);
	const file = serializeBike(source, input, true);
	expect(file.length).toBeGreaterThan(workflowLimit + 6 * inputLimit);
	expect(file.length).toBeLessThanOrEqual(projectLimit);
	const reopened = readBikeProject(file);
	expect(reopened.source).toBe(source);
	expect(reopened.resolve().rows[0]?.cells[0]).toBe(tsv.slice(2));
});

it("infers over whole columns and preserves quoted text and formulas", () => {
	const data = parseTable(
		'Trips\tStation\tExtra\r\n0\t"A\t""B""\nC"\t\r\n\t=1+1\t\r\n4\tX\t\r\n',
	);
	expect(data.columns.map((c) => c.type)).toEqual(["Number", "Text", "Text"]);
	expect(data.rows.map((r) => r.cells)).toEqual([
		[0, 'A\t"B"\nC', null],
		[null, "=1+1", null],
		[4, "X", null],
	]);
	expect(parseTable("ID\n1\n1e999").rows[0]?.cells).toEqual(["1"]);
});
it("handles a literal quote before a multiline field", () => {
	const table = parseTable(
		'Station\tTrips\r\nNorth"Annex\t2\r\n"A\r\nB"\t90071992547409910e-1',
	);
	expect(table.rows[1]?.cells).toEqual(["A\r\nB", Number.MAX_SAFE_INTEGER]);
});
it.each([
	"9007199254740991.1",
	"-9.0071992547409911e15",
	"9007199254740993",
	"-9007199254740993",
	"1e999",
	"1e-999",
])("reports out-of-range Trips %s", (value) => {
	expect(() => parseTable("Trips\n1\n" + value)).toThrow(/Row 3.*Trips/);
});
it("preserves quoted line endings through an embedded export", () => {
	const table = parseTable(
		'Station\tTrips\r\n"A\r\nB\rC\nD"\t9007199254740991\r\n',
	);
	const saved = serializeBike(
		'stations = input("Stations")',
		{ table, external: true },
		true,
	);
	for (const t of [table, readBikeProject(saved).resolve()])
		expect(t.rows[0]?.cells).toEqual(["A\r\nB\rC\nD", Number.MAX_SAFE_INTEGER]);
});
it.each([
	"",
	"a",
	"a\ta\n1\t2",
	"a\t\n1\t2",
	"a\tb\n1",
	'a\n"unfinished',
	`a\n${"é".repeat(inputLimit / 2)}`,
	`${Array.from({ length: 51 }, (_, i) => String(i)).join("\t")}\n1`,
	`a\n${"1\n".repeat(10001)}`,
])("rejects malformed or oversized tables %#", (text) => {
	expect(() => parseTable(text)).toThrow();
});
it("supports 10000 rows and 50 columns and opt-in data", () => {
	const text =
		Array.from({ length: 50 }, (_, i) => String(i)).join("\t") +
		"\n" +
		`${"1\t".repeat(49)}2\n`.repeat(10000);
	const table = parseTable(text);
	const source = 'stations = input("Stations")';
	const save = (include: boolean) =>
		serializeBike(source, { table, external: true }, include);
	expect(readBikeProject(save(true)).resolve().rows).toHaveLength(10000);
	expect(JSON.parse(save(false)).tsv).toBeUndefined();
	expect(readBikeProject(save(false)).missingInput).toBe("Stations");
});
