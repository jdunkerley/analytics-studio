import {
	tablePreview,
	WorkflowSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { bikeInput, stationDefinition } from "@analytics-studio/sdk/example";
import { AsyncDuckDB, VoidLogger } from "@duckdb/duckdb-wasm";
import worker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import wasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";

import { declarations, parseBikeSource } from "./bike-source";
export async function openBikeSession(table = bikeInput()) {
	const stations = {
		...stationDefinition,
		result: tablePreview(table.columns, table.rows),
	};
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
			const literal = parseBikeSource(source);
			const minimum = Number(literal);
			const reused = cache?.minimum === minimum;
			if (!cache || !reused) {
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
			return {
				source,
				logs: [
					`Evaluation ${++count} · DuckDB-Wasm · minimum ${minimum} · ${cache.preview.rowCount} rows · total ${cache.total}`,
					reused
						? "Reused all results."
						: "Recalculated minimum, busy and total. Retained stations.",
				],
				steps: [
					stations,
					{
						id: "minimum",
						name: "minimum",
						expression: literal,
						result: { kind: "scalar", value: minimum },
					},
					{
						id: "busy",
						name: "busy",
						expression: 'stations.filter(column="Trips", at_least=minimum)',
						result: cache.preview,
					},
					{
						id: "total",
						name: "total",
						expression: 'sum(busy, column="Trips")',
						result: { kind: "scalar", value: cache.total },
					},
				],
			};
		}
		const initial = await run(declarations.join("\n"));
		// Serialize access to the prepared statement. The SDK rejects superseded replies.
		let tail = Promise.resolve();
		return new WorkflowSession(initial, {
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
