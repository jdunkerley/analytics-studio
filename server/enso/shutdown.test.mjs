import assert from "node:assert/strict";
import { test } from "node:test";

process.env.ENSO_BIN = process.env.ENSO_IDE_ROOT = "test";
const { default: config } = await import("../../vite.config.ts");

for (const [configure, close] of [
	["configureServer", "closeServer"],
	["configurePreviewServer", "closePreviewServer"],
]) {
	test(`${close} waits for the mounted local project`, async () => {
		const gate = Promise.withResolvers();
		let mounted;
		const plugin = config.plugins.find(
			(entry) => entry.name === "studio-local",
		);
		await plugin[configure]({
			middlewares: {
				use: (_, handler) => {
					mounted = handler;
				},
			},
		});
		mounted.close = () => gate.promise;
		let done = false;
		const pending = Promise.resolve(plugin[close]()).then(() => {
			done = true;
		});
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(done, false);
		gate.resolve();
		await pending;
		assert.equal(done, true);
	});
}

test("failed startup retains a way to remove its temporary directory", async () => {
	const { createFixture } = await import("./fixture.mjs");
	const { rm } = await import("node:fs/promises");
	let attempts = 0;
	const failure = await createFixture(
		"missing-engine-for-studio-test",
		undefined,
		async (dir, options) => {
			if (++attempts === 1)
				throw Object.assign(Error("busy"), { code: "EBUSY" });
			await rm(dir, options);
		},
	).catch((error) => error);
	assert.equal(failure.code, "EBUSY");
	await failure.retryCleanup();
	assert.equal(attempts, 2);
});

test("Vite reports cleanup failures without logging private engine messages", async (t) => {
	const plugin = config.plugins.find((entry) => entry.name === "studio-local");
	const log = t.mock.method(console, "error", () => {});
	const failure = Error("private detail");
	await plugin.configureServer({
		middlewares: {
			use: (_, api) => {
				api.close = async () => {
					throw failure;
				};
			},
		},
	});
	await assert.rejects(plugin.closeServer(), failure);
	assert.equal(log.mock.callCount(), 1);
	assert.match(log.mock.calls[0].arguments.join(" "), /cleanup failed/);
	assert.doesNotMatch(log.mock.calls[0].arguments.join(" "), /private detail/);
});
