import assert from "node:assert/strict";
import { constants } from "node:os";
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

for (const reason of ["abort", "timeout"]) {
	test(`project creation ${reason} forces child close before removal`, async (t) => {
		const deadline = new AbortController();
		if (reason === "timeout")
			t.mock.method(AbortSignal, "timeout", (ms) => {
				assert.equal(ms, 30000);
				return deadline.signal;
			});
		const { createFixture } = await import("./fixture.mjs");
		const { ChildProcess } = await import("node:child_process");
		const { rm } = await import("node:fs/promises");
		const controller = new AbortController();
		const events = [];
		const spawn = ChildProcess.prototype.spawn;
		t.mock.method(
			ChildProcess.prototype,
			"spawn",
			function (options) {
				const kill = this.kill.bind(this);
				this.kill = (signal) => {
					// Simulate a POSIX child ignoring the initial termination request.
					if (signal !== "SIGKILL" && signal !== constants.signals.SIGKILL)
						return true;
					events.push("force");
					return kill(signal);
				};
				this.once("spawn", () => {
					if (reason === "abort") controller.abort();
					else deadline.abort();
				});
				this.once("close", () => events.push("close"));
				return spawn.call(this, options);
			},
			{ times: 1 },
		);
		await assert.rejects(
			createFixture(
				process.execPath,
				controller.signal,
				undefined,
				async (dir, options) => {
					events.push("remove");
					await rm(dir, options);
				},
			),
			{ name: "AbortError" },
		);
		assert.deepEqual(events, ["force", "close", "remove"]);
	});
}

test("project creation has no pipes for helpers to hold after launcher exit", async (t) => {
	const { createFixture } = await import("./fixture.mjs");
	const { ChildProcess } = await import("node:child_process");
	const deadline = new AbortController();
	t.mock.method(AbortSignal, "timeout", () => deadline.signal);
	const spawn = ChildProcess.prototype.spawn;
	let pipes;
	t.mock.method(
		ChildProcess.prototype,
		"spawn",
		function (options) {
			this.once("exit", () => deadline.abort());
			const result = spawn.call(this, options);
			pipes = this.stdio.map(Boolean);
			return result;
		},
		{ times: 1 },
	);
	const error = await createFixture(process.execPath).catch((error) => error);
	assert.deepEqual(pipes, [false, false, false]);
	assert.equal(error, deadline.signal.reason);
});

test("blank menu is available only for editable loopback development", () => {
	const plugin = config.plugins.find((entry) => entry.name === "studio-local");
	const previous = process.env.STUDIO_ENSO_EDIT;
	try {
		const enabled = (
			host = "127.0.0.1",
			command = "serve",
			isPreview = false,
		) =>
			plugin.config({ server: { host } }, { command, isPreview }).define[
				"import.meta.env.STUDIO_BLANK"
			];
		delete process.env.STUDIO_ENSO_EDIT;
		assert.equal(enabled(), "false");
		process.env.STUDIO_ENSO_EDIT = "1";
		assert.equal(enabled(), "true");
		assert.equal(enabled("localhost"), "false");
		assert.equal(enabled(undefined, "build"), "false");
		assert.equal(enabled(undefined, "serve", true), "false");
	} finally {
		if (previous === undefined) delete process.env.STUDIO_ENSO_EDIT;
		else process.env.STUDIO_ENSO_EDIT = previous;
	}
});

test("only a test build can include the Enso client without its server", () => {
	const plugin = config.plugins.find((entry) => entry.name === "studio-client");
	const previous = process.env.STUDIO_ENSO_CLIENT;
	const check = (outDir, command = "build") =>
		plugin.configResolved({ root: process.cwd(), command, build: { outDir } });
	try {
		delete process.env.STUDIO_ENSO_CLIENT;
		check("dist");
		process.env.STUDIO_ENSO_CLIENT = "1";
		check(".playwright/enso-client/dist");
		check("dist", "serve");
		assert.throws(() => check("dist"), /only for tests/);
		assert.throws(() => check(".playwright/../dist"), /only for tests/);
	} finally {
		if (previous === undefined) delete process.env.STUDIO_ENSO_CLIENT;
		else process.env.STUDIO_ENSO_CLIENT = previous;
	}
});
