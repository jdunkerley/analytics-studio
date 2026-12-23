import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { createServer } from "vite";

// Import the app adapter directly in Chromium so test inputs never need
// a production route, query parameter or global hook.
test("DuckDB filters and totals the full input including rows beyond the preview", async ({
	page,
}) => {
	const server = await createServer({
		configFile: false,
		// This adapter optimizes a different dependency set from the Studio editor.
		cacheDir: "node_modules/.vite-profile-adapter",
		server: { host: "127.0.0.1", port: 0, hmr: false },
		optimizeDeps: { entries: ["src/bike-session.ts"] },
	});
	try {
		expect(resolve(server.config.cacheDir)).not.toBe(
			resolve("node_modules/.vite"),
		);
		await server.listen();
		const url = server.resolvedUrls?.local[0];
		if (!url) throw new Error("Missing adapter test URL");
		await page.route(url, (route) =>
			route.fulfill({
				contentType: "text/html",
				body: "<title>Adapter test</title>",
			}),
		);
		await page.goto(url);
		const results = await page.evaluate(async () => {
			const modulePath = "/src/bike-session.ts";
			const { openBikeSession } = (await import(
				modulePath
			)) as typeof import("../src/bike-session");
			const sample = await openBikeSession();
			try {
				const source = sample
					.read()
					.source.replace("200", "160")
					.replaceAll("minimum", "cutoff");
				const files = sample.files;
				if (!files) throw new Error("Project files unavailable");
				const reopened = await files
					.prepare(files.serialize(source, false))
					.open();
				try {
					const filter = reopened
						.read()
						.snapshot.steps.find((step) => step.id === "busy");
					return { filter, source: reopened.read().source };
				} finally {
					reopened.close();
				}
			} finally {
				sample.close();
			}
		});
		expect(results.filter?.bindings).toEqual([
			{ argument: "table", kind: "table", stepId: "stations", offset: 0 },
			{ argument: "at_least", kind: "scalar", stepId: "minimum", offset: 41 },
		]);
		expect(results.source).toContain("at_least=cutoff");
		const [large, sparse] = await page.evaluate(async () => {
			const modulePath = "/src/bike-session.ts";
			const { openBikeSession } = (await import(
				modulePath
			)) as typeof import("../src/bike-session");
			async function run(values: (number | null)[]) {
				const session = await openBikeSession({
					columns: [
						{ id: "station", label: "Station" },
						{ id: "trips", label: "Trips" },
					],
					rows: values.map((n, i) => ({
						id: String(i),
						cells: [`Station ${i}`, n],
					})),
				});
				try {
					const source = session.read().source.replace("200", "0");
					await session.edit(source);
					const first = session.read().snapshot;
					await session.edit(`${source} # same`);
					return {
						steps: first.steps,
						reused:
							first.steps[2]?.result ===
							session.read().snapshot.steps[2]?.result,
					};
				} finally {
					session.close();
				}
			}
			return [
				await run(Array.from({ length: 150 }, (_, i) => i + 1)),
				await run([0, null, 4]),
			] as const;
		});
		expect(large.steps[2]?.result).toMatchObject({
			rowCount: 150,
			rows: { length: 100 },
			profiles: [{}, { mean: 75.5 }],
		});
		expect(large.steps[3]?.result).toMatchObject({ value: 11325 });
		expect(large.reused).toBe(true);
		expect(sparse.steps[0]?.result).toMatchObject({
			rowCount: 3,
			profiles: [{}, { missing: 1, mean: 2 }],
		});
		expect(sparse.steps[2]?.result).toMatchObject({
			rowCount: 2,
			profiles: [{}, { missing: 0, minimum: 0, mean: 2 }],
		});
		expect(sparse.steps[3]?.result).toMatchObject({ value: 4 });
	} finally {
		await server.close();
	}
});
