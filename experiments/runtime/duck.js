import { AsyncDuckDB, VoidLogger } from "@duckdb/duckdb-wasm";
import worker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import wasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
export async function open() {
	const db = new AsyncDuckDB(new VoidLogger(), new Worker(worker));
	await db.instantiate(wasm);
	const connection = await db.connect();
	const query = async (sql, ...values) => {
		const statement = await connection.prepare(sql);
		try {
			return await statement.query(...values);
		} finally {
			await statement.close();
		}
	};
	let minimum;
	return {
		async evaluate(data) {
			const result = {};
			if (data.source) {
				await connection.query(
					"CREATE OR REPLACE TABLE stations(Trips DOUBLE)",
				);
				await query(
					"INSERT INTO stations SELECT CASE i%4 WHEN 0 THEN ? WHEN 1 THEN 212 WHEN 2 THEN 161 ELSE 98 END FROM range(CAST(? AS BIGINT)) AS t(i)",
					data.first,
					data.copies * 4,
				);
			}
			if (data.threshold) minimum = data.minimum;
			if (data.filter) {
				const table = await query(
					data.column === "Trips"
						? "SELECT COUNT(*)::DOUBLE AS n, COALESCE(SUM(Trips),0) AS total FROM stations WHERE Trips >= ?"
						: "SELECT COUNT(*)::DOUBLE AS n, COALESCE(SUM(Trips),0) AS total FROM stations WHERE Trip >= ?",
					minimum,
				);
				result.count = table.get(0).n;
				result.total = table.get(0).total;
			}
			if (data.sibling)
				result.sibling = (
					await connection.query(
						data.costly
							? "SELECT SUM((Trips-k)*(Trips-k)) AS sibling FROM stations CROSS JOIN range(64) AS candidates(k)"
							: "SELECT SUM(Trips*Trips) AS sibling FROM stations",
					)
				).get(0).sibling;
			return result;
		},
		async memory() {
			return (
				await connection.query(
					"SELECT SUM(memory_usage_bytes)::DOUBLE AS bytes FROM duckdb_memory()",
				)
			).get(0).bytes;
		},

		close: () => db.terminate(),
	};
}
