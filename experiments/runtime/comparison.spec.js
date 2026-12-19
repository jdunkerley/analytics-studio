import { statSync } from "node:fs";
import { cpus } from "node:os";
import { expect, test } from "@playwright/test";

import { cancellable } from "./session.js";

test("memory reads cannot take a pending evaluation's reply", async () => {
	const session = cancellable({
		evaluate: () => new Promise(() => {}),
		memory: () => 42,
		close: () => {},
	});
	const pending = session.evaluate({});
	await expect(session.memory()).rejects.toThrow("Overlapping");
	const rejected = expect(pending).rejects.toMatchObject({
		name: "AbortError",
	});
	await session.close();
	await rejected;
	await expect(session.memory()).rejects.toThrow("Session closed");
});

for (const engine of ["local", "duck"])
	for (const policy of ["full", "incremental"]) {
		test(`${engine} ${policy}`, async ({
			page,
			baseURL,
			browser,
		}, testInfo) => {
			test.setTimeout(90000);
			let closed = 0;
			page.on("worker", (worker) =>
				worker.on("close", () => {
					closed++;
				}),
			);
			const external = [];
			const assets = new Set();
			await page.route("**/*", (route) => {
				const url = new URL(route.request().url());
				if (url.origin === baseURL) return route.continue();
				external.push(url.origin);
				return route.abort();
			});
			page.on("response", (response) => {
				const name = new URL(response.url()).pathname;
				if (/^\/assets\/[\w.-]+$/.test(name)) assets.add(name);
			});
			await page.goto("/");
			await page.waitForFunction(() => typeof window.run === "function");
			const report = await page.evaluate(
				([engine, policy]) => window.run(engine, policy),
				[engine, policy],
			);
			if (engine === "duck") {
				expect(report.error).toMatch(/"Trip" not found/);
				expect(report.error).toContain('Candidate bindings: "Trips"');
				expect(report.error).toContain("WHERE Trip");
			} else expect(report.error).toBe('Unknown filter column "Trip"');
			await expect.poll(() => closed).toBe(2);
			expect(external).toEqual([]);
			for (const { scenario, counts } of report.samples) {
				const all = policy === "full";
				const shared = scenario === "shared";
				expect(counts).toEqual({
					...(all || shared ? { source: 20 } : {}),
					...(all || !shared ? { threshold: 20 } : {}),
					filter: 20,
					total: 20,
					...(shared || (all && scenario !== "chain") ? { sibling: 20 } : {}),
				});
			}
			const bytes = [...assets].map((name) => [
				name,
				statSync(new URL(`./dist${name}`, import.meta.url)).size,
			]);
			expect(
				bytes.some(([name, size]) => name.includes("worker") && size > 0),
			).toBe(true);
			if (engine === "duck")
				expect(
					bytes.some(([name, size]) => name.endsWith(".wasm") && size > 0),
				).toBe(true);
			const data = {
				engine,
				policy,
				chromium: browser.version(),
				cpu: cpus()[0]?.model,
				assets: bytes,
				...report,
			};
			console.log(JSON.stringify(data));
			await testInfo.attach("measurements", {
				body: JSON.stringify(data, null, 2),
				contentType: "application/json",
			});
		});
	}
