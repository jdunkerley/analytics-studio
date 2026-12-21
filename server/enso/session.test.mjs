import assert from "node:assert/strict";
import { test } from "node:test";

const engine = process.env.ENSO_IDE_ROOT && process.env.ENSO_BIN;
test("Studio starts a real Enso project and reads live Table methods", {
	skip: !engine && "Set ENSO_BIN to run the integration suite",
	timeout: 150000,
}, async (t) => {
	const { createFixture } = await import("./fixture.mjs");
	const { openSession } = await import("./session.mjs");
	const fixture = await createFixture(engine);
	let session;
	t.after(async () => {
		await session?.close();
		await fixture.close();
	});
	session = await openSession({ engine, project: fixture.project });

	assert.match(session.file.content, /row_count/);
	assert.ok(Number.isInteger(session.snapshot.currentVersion));
	assert.equal(
		new Set(session.snapshot.entries.map((e) => e.id)).size,
		session.snapshot.entries.length,
	);
	assert.ok(session.snapshot.currentVersion > 0);
	const { projectGraph } = await import("./graph.mjs");
	const graph = await projectGraph(session.file.content, {
		graphId: session.rootId,
		revision: 0,
		types: session.types,
	});
	assert.deepEqual(
		graph.nodes.map((n) => n.outputs[0].type.split(".").at(-1)),
		["Table", "Integer"],
	);
	assert.ok(
		session.snapshot.entries.some(
			({ suggestion: s }) =>
				s.name === "take" && s.selfType?.endsWith(".Table"),
		),
	);
	assert.ok(
		[...session.types.values()].flat().some((t) => t.endsWith(".Table")),
	);
	await session.close();
	assert.throws(() => process.kill(session.pid, 0), { code: "ESRCH" });
	await fixture.close();
	const { access } = await import("node:fs/promises");
	await assert.rejects(access(fixture.project), { code: "ENOENT" });
	await assert.rejects(
		session.request("search/getSuggestionsDatabase", {}),
		/closed/,
	);
});
test("execution failure ends startup promptly and ignores other contexts", async () => {
	const { EventEmitter } = await import("node:events");
	const { waitForMain } = await import("./session.mjs");
	const events = new EventEmitter();
	const ready = waitForMain(events, "main", AbortSignal.timeout(2000));
	events.emit("executionContext/executionComplete", { contextId: "old" });
	events.emit("executionContext/executionFailed", { contextId: "main" });
	await assert.rejects(ready, /execution failed/);
	assert.deepEqual(events.eventNames(), []);
});
test("an execution failure and a deadline both interrupt a blocked startup RPC", async () => {
	const { sendRpc } = await import("./session.mjs");
	const pending = new Map();
	const ws = { send() {} };
	const controller = new AbortController();
	const failed = Promise.withResolvers();
	const push = sendRpc(
		ws,
		pending,
		"executionContext/push",
		{},
		controller.signal,
		failed.promise,
	);
	failed.reject(Error("execution failed"));
	await assert.rejects(push, /execution failed/);
	const query = sendRpc(
		ws,
		pending,
		"search/getSuggestionsDatabase",
		{},
		controller.signal,
	);
	controller.abort(Error("expired"));
	await assert.rejects(query, /expired/);
	assert.equal(pending.size, 0);
});

test("startup cleanup defers fixture removal while the engine is still running", async () => {
	const { failStartup } = await import("./session.mjs");
	let running = true,
		removed = false;
	const failure = await failStartup(Error("open"), async () => {
		if (running)
			throw Object.assign(Error("still running"), { enginePending: true });
	}).catch((error) => error);
	const outer = await failStartup(failure, async () => {
		removed = true;
	}).catch((error) => error);
	assert.equal(removed, false);
	await assert.rejects(outer.retryCleanup());
	assert.equal(removed, false);
	running = false;
	await outer.retryCleanup();
	assert.equal(removed, true);
});
