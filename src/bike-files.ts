import type {
	SessionCore,
	SessionFiles,
	StudioSession,
} from "@analytics-studio/sdk";
import { readBikeProject, serializeBike, type Table } from "./bike-project";
import { parseTable } from "./import-table";

/** Start a session for a table, and for the sample without one. `external` says that the
 * source reads its rows from outside. */
export type OpenBike = (
	table?: Table,
	source?: string,
	external?: boolean,
) => Promise<StudioSession>;

/** Reads the Code that a session has confirmed. The engine's own snapshot can hold Code that
 * was evaluated and still waits for an answer, which must never be saved. */
export function confirmedSource(core: Pick<SessionCore, "read">) {
	return () => core.read().document?.source ?? "";
}

/** What Studio can save, open and import for a Bike project. `source` reads the confirmed
 * Code. */
export function bikeFiles(
	source: () => string,
	{ table, external }: { readonly table: Table; readonly external: boolean },
	open: OpenBike,
): SessionFiles {
	function imported(text: string, format: "csv" | "tsv", source?: string) {
		const table = parseTable(text, format);
		const numeric = table.columns.some(
			(c) => c.label === "Trips" && c.type === "Number",
		);
		const initial =
			source ??
			'stations = input("Stations")' +
				(numeric ? '\ntotal = sum(stations, column="Trips")' : "");
		return {
			columns: table.columns,
			rows: table.rows,
			note: numeric
				? undefined
				: "Sum and Filter require a numeric Trips column.",
			open: () => open(table, initial, true),
		};
	}
	return {
		storageKey: "studio.current",
		fileName: "workflow.json",
		dataLabel: `${external ? "Stations" : "Bike trips"} · ${table.rows.length} rows`,
		paste: (text) => imported(text, "tsv"),
		csv: (text) => imported(text, "csv"),
		create: () => open(undefined, ""),
		serialize: ({ includeData = false } = {}) =>
			serializeBike(source(), { table, external }, includeData),
		prepare(text) {
			const { missingInput, source, external, resolve } = readBikeProject(text);
			return {
				missingInput,
				...(missingInput && {
					paste: (text: string) => imported(text, "tsv", source),
					csv: (text: string) => imported(text, "csv", source),
				}),
				open: (input) => open(resolve(input), source, external),
			};
		},
	};
}
