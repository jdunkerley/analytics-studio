import type { InputBinding } from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { parseBikeSource } from "./bike-source";

import { parseTable, projectLimit, workflowLimit } from "./import-table";
export type Table = ReturnType<typeof bikeInput> & {
	tsv?: string;
	csv?: string;
};
export const maxBytes = workflowLimit;
// Only the filter threshold takes a scalar reference in this four-role grammar.
export function bindings(
	refs: readonly { id: string }[],
	literal?: string,
): InputBinding[] {
	const inputs = refs.map<InputBinding>(({ id }) =>
		id === "minimum" || id === "alternate"
			? { argument: "at_least", kind: "scalar", stepId: id }
			: { argument: "table", kind: "table", stepId: id },
	);
	if (literal !== undefined)
		inputs.push({ argument: "at_least", kind: "scalar", literal });
	return inputs;
}
function metadata(source: string, expectedExternal?: boolean) {
	const { steps, external, threshold } = parseBikeSource(
		source,
		expectedExternal,
	);
	return {
		// Keep downloads readable by the original reader whenever its grammar permits.
		version:
			steps.some(
				(s) =>
					s.missingTable !== undefined ||
					source[s.nameFrom + s.name.length] === ":",
			) || source.split(/\r\n?|\n/).includes("@bike:external")
				? 6
				: steps.some(
							(s) =>
								s.id === "secondTotal" ||
								(s.id === "total" && s.references[0]?.id === "stations"),
						)
					? 3
					: threshold &&
							steps.some((s) => s.id === "minimum") &&
							steps.some((s) => s.id === "total")
						? 1
						: 2,
		adapter: "bike-trips",
		source,
		input: external ? "external" : "bike-trips",
		steps: steps.map(({ id, name, references }) => ({
			id,
			name,
			bindings: bindings(
				references,
				id === "busy" && threshold && !threshold.stepId
					? threshold.token
					: undefined,
			),
		})),
	};
}
function check(valid: unknown): asserts valid {
	if (!valid) throw new Error("Invalid project or station data.");
}
// Walk only the expected, shallow shape. Object member order is immaterial.
function matches(value: unknown, expected: unknown): boolean {
	if (!expected || typeof expected !== "object") return value === expected;
	if (
		!value ||
		typeof value !== "object" ||
		Array.isArray(value) !== Array.isArray(expected)
	)
		return false;
	return (
		Object.keys(value).length === Object.keys(expected).length &&
		Object.entries(expected).every(
			([key, item]) =>
				Object.hasOwn(value, key) && matches(Reflect.get(value, key), item),
		)
	);
}
function parse(text: string, limit = maxBytes): unknown {
	check(new TextEncoder().encode(text).length <= limit);
	try {
		return JSON.parse(text);
	} catch {
		throw new Error("Expected a valid JSON file.");
	}
}
function tableFrom(rows: unknown): Table {
	check(Array.isArray(rows) && rows.length <= 5000);
	return {
		columns: bikeInput().columns,
		rows: rows.map((cells, i) => {
			check(
				Array.isArray(cells) &&
					cells.length === 2 &&
					typeof cells[0] === "string" &&
					(cells[1] === null ||
						(Number.isFinite(cells[1]) &&
							Math.abs(cells[1]) <= Number.MAX_SAFE_INTEGER)),
			);
			return { id: String(i), cells: [cells[0], cells[1]] };
		}),
	};
}
export function serializeBike(
	source: string,
	{ table, external }: { table: Table; external: boolean },
	includeData: boolean,
) {
	const doc = metadata(source, external);
	if (
		external &&
		(table.tsv !== undefined || table.csv !== undefined) &&
		includeData
	) {
		const base = JSON.stringify(doc);
		if (new TextEncoder().encode(base).length > maxBytes)
			throw new Error(
				"Workflow exceeds 2 MB. Shorten the source before exporting.",
			);
		const text = JSON.stringify({
			...doc,
			...(table.csv !== undefined
				? { version: doc.version === 6 ? 6 : 5, csv: table.csv }
				: { version: doc.version === 6 ? 6 : 4, tsv: table.tsv }),
		});
		if (new TextEncoder().encode(text).length > projectLimit)
			throw new Error("Project too large. Export the workflow without data.");
		return text;
	}
	const rows = includeData ? table.rows.map((r) => r.cells) : undefined;
	if (rows) {
		if (external) tableFrom(rows);
		else
			check(
				matches(
					rows,
					bikeInput().rows.map((row) => row.cells),
				),
			);
	}
	const text = JSON.stringify({ ...doc, rows }, null, 2);
	if (new TextEncoder().encode(text).length > maxBytes)
		throw new Error("Project exceeds 2 MB. Save workflow only.");
	return text;
}
export function readBikeProject(text: string) {
	const doc = parse(text, projectLimit);
	check(doc && typeof doc === "object" && "adapter" in doc);
	if (doc.adapter !== "bike-trips")
		throw new Error("This project needs an unavailable adapter.");
	check(
		"version" in doc &&
			(doc.version === 1 ||
				doc.version === 2 ||
				doc.version === 3 ||
				doc.version === 4 ||
				doc.version === 5 ||
				doc.version === 6) &&
			"source" in doc &&
			typeof doc.source === "string",
	);
	const { source } = doc;
	check(source.length <= maxBytes);
	const expected = metadata(source);
	if (
		doc.version === 4 ||
		doc.version === 5 ||
		(doc.version === 6 && ("csv" in doc || "tsv" in doc))
	) {
		check((doc.version === 6) === (expected.version === 6));
		const format =
			doc.version === 4 || (doc.version === 6 && "tsv" in doc) ? "tsv" : "csv";
		const raw: unknown = Reflect.get(doc, format);
		check(expected.input === "external" && typeof raw === "string");
		check(matches(doc, { ...expected, version: doc.version, [format]: raw }));
		check(
			new TextEncoder().encode(JSON.stringify(expected)).length <= maxBytes,
		);
		const table = parseTable(raw, format);
		return {
			source,
			external: true,
			missingInput: undefined,
			resolve: (_input?: string) => table,
		};
	}
	check(new TextEncoder().encode(text).length <= maxBytes);
	const rows = "rows" in doc ? doc.rows : undefined;
	const fields = { ...doc };
	Reflect.deleteProperty(fields, "rows");
	check(matches(fields, expected));
	const sample = bikeInput();
	const external = expected.input === "external";
	if (!external && rows !== undefined)
		check(
			matches(
				rows,
				sample.rows.map((r) => r.cells),
			),
		);
	const table = external
		? rows === undefined
			? undefined
			: tableFrom(rows)
		: sample;
	return {
		source,
		external,
		missingInput: table ? undefined : "Stations",
		resolve: (input?: string) => {
			if (table) return table;
			if (input === undefined) throw new Error("Reconnect Stations first.");
			return tableFrom(parse(input));
		},
	};
}
