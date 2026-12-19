import {
	tablePreview,
	WorkflowSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { AsyncDuckDB, VoidLogger } from "@duckdb/duckdb-wasm";
import worker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import wasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import { bikeOperations } from "./bike-operations";
import { bindings, readBikeProject, serializeBike } from "./bike-project";
import { declarations, parseBikeSource, patchBikeSource } from "./bike-source";
export async function openBikeSession(
	input?: ReturnType<typeof bikeInput>,
	initialSource?: string,
	external = input !== undefined,
): Promise<WorkflowSession> {
	const table = input ?? bikeInput();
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
			await insert.query(i, row.cells[1]);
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
		let count = 0;
		async function run(source: string): Promise<WorkflowSnapshot> {
			const { steps, minimum, threshold } = parseBikeSource(source, external);

			if (!threshold || minimum === undefined)
				return {
					source,
					logs: [steps.length ? "Inputs ready." : "Choose a source to begin."],
					steps: steps.map(({ id, name, expression, range }) => ({
						id,
						name,
						expression,
						range,
						bindings: [],
						editableValue: id !== "stations",
						result:
							id === "stations"
								? stations
								: { kind: "scalar" as const, value: Number(expression) },
					})),
				};
			const reused = cache?.minimum === minimum;
			const hasSum = steps.some((step) => step.id === "total");
			if (!cache || !reused) {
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
			const { preview, total } = cache;
			return {
				source,
				logs: [
					`Evaluation ${++count} · DuckDB-Wasm · ${threshold.stepId ? threshold.token : "literal"} ${minimum} · ${preview.rowCount} ${preview.rowCount === 1 ? "row" : "rows"}${hasSum ? ` · total ${total}` : ""}`,
					!hasSum
						? reused
							? "Reused the filter result."
							: "Recalculated the threshold and filter. Retained the input table."
						: reused
							? "Reused the filter and sum results."
							: "Recalculated the threshold, filter and sum. Retained the input table.",
				],
				steps: steps.map(({ id, name, expression, range, references }) => {
					const step = {
						id,
						name,
						expression,
						range,
						bindings: bindings(
							references,
							id === "busy" && !threshold.stepId ? threshold.token : undefined,
						),
					};
					switch (id) {
						case "stations":
							return { ...step, result: stations };
						case "minimum":
						case "alternate":
							return {
								...step,
								editableValue: true,
								result: { kind: "scalar", value: Number(expression) },
							};
						case "busy":
							return { ...step, result: preview };
						default:
							return {
								...step,
								result: { kind: "scalar", value: total },
							};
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
		return new WorkflowSession(initial, {
			operations: bikeOperations,
			reconnect: true,
			files: {
				create: () => openBikeSession(undefined, ""),
				inputLabel: `${external ? "Stations" : "Bike trips"} · ${table.rows.length} rows`,
				serialize: (source, include) =>
					serializeBike(source, { table, external }, include),
				prepare(text) {
					const project = readBikeProject(text);
					return {
						missingInput: project.missingInput,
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
