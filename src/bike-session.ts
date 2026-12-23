import {
	stepResults,
	tablePreview,
	WorkflowSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { AsyncDuckDB, VoidLogger } from "@duckdb/duckdb-wasm";
import worker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import wasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import { bikeCapabilities } from "./bike-capabilities";
import { planBikeConnection } from "./bike-connection";
import { planBikeEdit } from "./bike-edits";
import { bikeGraph } from "./bike-graph";
import {
	bikeComponents,
	bikeOperations,
	describeBikeComponents,
} from "./bike-operations";
import { readBikeProject, serializeBike, type Table } from "./bike-project";
import { declarations, parseBikeSource, patchBikeSource } from "./bike-source";
import { bikeSteps } from "./bike-steps";
import { parseTable } from "./import-table";

function importTable(text: string, format: "csv" | "tsv", source?: string) {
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
		open: () => openBikeSession(table, initial),
	};
}
export async function openBikeSession(
	input?: Table,
	initialSource?: string,
	external = input !== undefined,
): Promise<WorkflowSession> {
	const table: Table = input ?? bikeInput();
	const trips = table.columns.findIndex((c) => c.label === "Trips");
	const numeric =
		(table.tsv === undefined && table.csv === undefined) ||
		(trips >= 0 && table.rows.some((r) => typeof r.cells[trips] === "number"));
	const stations = tablePreview(table.columns, table.rows);
	const db = new AsyncDuckDB(new VoidLogger(), new Worker(worker));
	const close = () => {
		void db
			.terminate()
			.catch(() => console.warn("DuckDB worker cleanup failed"));
	};
	try {
		await db.instantiate(wasm);
		const connection = await db.connect();
		await connection.query("CREATE TABLE stations (idx INTEGER, trips DOUBLE)");
		const insert = await connection.prepare(
			"INSERT INTO stations VALUES (?, ?)",
		);
		for (const [i, row] of table.rows.entries())
			await insert.query(i, numeric ? row.cells[trips] : null);
		await insert.close();
		const filter = await connection.prepare(
			"SELECT idx, SUM(trips) OVER () AS total FROM stations WHERE trips >= ? ORDER BY idx",
		);
		let cache:
			| {
					minimum: number;
					preview: ReturnType<typeof tablePreview>;
					total: number;
			  }
			| undefined;
		let fullTotal: number | undefined;
		let count = 0;
		async function run(source: string): Promise<WorkflowSnapshot> {
			const parsed = parseBikeSource(source, external);
			const { steps, minimum, threshold } = parsed;

			const direct = steps.some(
				(s) =>
					(s.id === "total" || s.id === "secondTotal") &&
					s.references[0]?.id === "stations",
			);
			if (!numeric && (direct || threshold))
				throw new Error("Sum and Filter require a numeric Trips column.");
			if (direct && fullTotal === undefined) {
				const all = await connection.query(
					"SELECT COALESCE(SUM(trips),0) AS total FROM stations",
				);
				fullTotal = all.get(0)?.total ?? 0;
			}
			const reused = cache?.minimum === minimum;
			const hasSum = steps.some((s) => s.references[0]?.id === "busy");
			if (minimum !== undefined && (!cache || !reused)) {
				// Only the bound number reaches SQL, never source text or step names.
				const result = await filter.query(minimum);
				const rows = result.toArray().map((record) => {
					const row = table.rows[record.idx];
					if (!row) throw new Error("Invalid station index");
					return row;
				});
				cache = {
					minimum,
					preview: tablePreview(table.columns, rows),
					total: result.get(0)?.total ?? 0,
				};
			}
			const preview = minimum !== undefined ? cache?.preview : undefined;
			const total = preview ? cache?.total : undefined;
			return {
				source,
				logs: [
					...(threshold && preview
						? [
								`Evaluation ${++count} · DuckDB-Wasm · ${threshold.stepId ? threshold.token : "literal"} ${minimum} · ${preview.rowCount} ${preview.rowCount === 1 ? "row" : "rows"}${hasSum ? ` · total ${total}` : ""}`,
								!hasSum
									? reused
										? "Reused the filter result."
										: "Recalculated the threshold and filter. Retained the input table."
									: reused
										? "Reused the filter and sum results."
										: "Recalculated the threshold, filter and sum. Retained the input table.",
							]
						: [steps.length ? "Inputs ready." : "Choose a source to begin."]),
					...(direct ? ["All stations · total " + fullTotal] : []),
				],
				steps: bikeSteps(parsed).map((step) => {
					const { id, expression, range } = step;
					switch (id) {
						case "stations":
							return { ...step, replacements: [], result: stations };
						case "minimum":
						case "alternate":
							return {
								...step,
								editableValue: true,
								result: { kind: "scalar", value: Number(expression) },
							};
						case "busy":
							if (!preview)
								return {
									...step,
									blocked: true,
									result: tablePreview(table.columns, []),
								};
							return {
								...step,
								member: {
									argument: "table",
									call: expression.slice(expression.indexOf(".") + 1),
								},
								replacements: ["stations"],
								result: preview,
							};
						default: {
							const raw = step.bindings[0]?.stepId === "stations";
							const value = raw
								? fullTotal
								: step.bindings[0]?.stepId === "busy"
									? total
									: undefined;
							if (value === undefined)
								return {
									...step,
									blocked: true,
									result: { kind: "scalar", value: "" },
								};
							return {
								insert:
									raw &&
									!threshold &&
									!steps.some(
										(s) =>
											(s.id === "minimum" || s.id === "alternate") &&
											s.range.from > range.from,
									)
										? {
												argument: "table",
												label: "Insert filter",
												parameterLabel: "Minimum trips",
												component: bikeComponents.Filter,
												defaultValue: "200",
											}
										: undefined,
								...step,
								result: { kind: "scalar", value },
							};
						}
					}
				}),
			};
		}
		const initial = await run(
			initialSource ??
				(external
					? declarations
							.join("\n")
							.replace('sample("Bike trips")', 'input("Stations")')
					: declarations.join("\n")),
		);
		// Serialize access to the prepared statement. The SDK rejects superseded replies.
		let tail = Promise.resolve();
		const graphId = crypto.getRandomValues(new Uint32Array(4)).join("-");
		return new WorkflowSession(initial, {
			results: stepResults,
			capabilities: (snapshot) => bikeCapabilities(snapshot, numeric),
			components: (snapshot, context) =>
				describeBikeComponents(snapshot, context, numeric),
			planGraphEdit: (snapshot, commands) =>
				planBikeEdit(snapshot, commands, numeric),
			graph: (snapshot) => bikeGraph(graphId, snapshot),
			planConnection: planBikeConnection,
			operations: (snapshot) =>
				bikeOperations(snapshot).filter((op) => numeric || !op.producer),
			reconnect: true,
			files: {
				paste: (text) => importTable(text, "tsv"),
				csv: (text) => importTable(text, "csv"),
				create: () => openBikeSession(undefined, ""),
				inputLabel: `${external ? "Stations" : "Bike trips"} · ${table.rows.length} rows`,
				serialize: (source, include) =>
					serializeBike(source, { table, external }, include),
				prepare(text) {
					const project = readBikeProject(text);
					return {
						missingInput: project.missingInput,
						paste: project.missingInput
							? (text) => importTable(text, "tsv", project.source)
							: undefined,
						csv: project.missingInput
							? (text) => importTable(text, "csv", project.source)
							: undefined,
						open: (input) =>
							openBikeSession(
								project.resolve(input),
								project.source,
								project.external,
							),
					};
				},
			},
			patch: patchBikeSource,
			close,
			evaluate(source) {
				const next = tail.then(() => run(source));
				tail = next.then(
					() => {},
					() => {},
				);
				return next;
			},
		});
	} catch (error) {
		close();
		throw error;
	}
}
