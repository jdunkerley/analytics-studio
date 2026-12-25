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

/** What Studio can save, open and import for a Bike project. It writes the Code that `core`
 * has confirmed. The engine's own snapshot can hold Code that was evaluated and still waits
 * for an answer, which must never be saved. */
export function bikeFiles(
	core: Pick<SessionCore, "read">,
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
		dataNote:
			"Workflow only keeps code, including literals and comments. External rows must be reconnected.",
		pasteExample: "Station\tTrips\nMarket\t4",
		paste: (text) => imported(text, "tsv"),
		csv: (text) => imported(text, "csv"),
		create: () => open(undefined, ""),
		serialize({ includeData = false } = {}) {
			const { document } = core.read();
			// Never an empty project in place of one that cannot be read.
			if (!document) throw Error("This project has no Code to save.");
			return serializeBike(document.source, { table, external }, includeData);
		},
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
