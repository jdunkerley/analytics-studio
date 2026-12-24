import assert from "node:assert/strict";
import { test } from "node:test";

const engine = process.env.ENSO_IDE_ROOT && process.env.ENSO_BIN;
test("slow startup runs main exactly once, even after the former retry deadline", async (t) => {
	const { startMain } = await import("./session.mjs");
	const run = Promise.withResolvers();
	const request = t.mock.fn();
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const ready = startMain(request, "main", run.promise);
	await new Promise((resolve) => setImmediate(resolve));
	t.mock.timers.tick(30000);
	await new Promise((resolve) => setImmediate(resolve));
	run.resolve(true);
	await ready;
	assert.deepEqual(
		request.mock.calls.map(({ arguments: [method, params] }) => [
			method,
			params.contextId,
			params.execute,
		]),
		[["executionContext/push", "main", true]],
	);
});
test("reopen a saved scalar module without loading Table", {
	skip: !engine && "Set ENSO_BIN and ENSO_IDE_ROOT",
	timeout: 150000,
}, async (t) => {
	const { createFixture } = await import("./fixture.mjs");
	const { openSession } = await import("./session.mjs");
	const { trackSource, projectGraph } = await import("./graph.mjs");
	const saved = await trackSource(
		"from Standard.Base import all\n\nmain =\n    n = 7\n    n\n",
	);
	const fixture = await createFixture(engine, undefined, saved);
	t.after(() => fixture.close());
	const session = await openSession({ engine, project: fixture.project });
	try {
		const graph = await projectGraph(session.file.content, {
			graphId: session.rootId,
			revision: 0,
			types: session.types,
		});
		assert.match(graph.nodes[0].outputs[0].type, /Integer$/);
	} finally {
		await session.close();
	}
});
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
for (const outcome of ["Panic", "DataflowError", "Value"])
	test(`startup checks the final ${outcome} after completion`, async () => {
		const { EventEmitter } = await import("node:events");
		const { waitForMain } = await import("./session.mjs");
		const events = new EventEmitter();
		const ready = waitForMain(
			events,
			"main",
			AbortSignal.timeout(2000),
			"result",
		);
		function emit(expressionId, type) {
			events.emit("executionContext/expressionUpdates", {
				contextId: "main",
				updates: [{ expressionId, type: ["Integer"], payload: { type } }],
			});
		}
		emit("card", "Value");
		emit("result", "Pending");
		events.emit("executionContext/executionComplete", { contextId: "main" });
		assert.equal(events.listenerCount("executionContext/expressionUpdates"), 1);
		emit("result", outcome);
		if (outcome === "Value") assert.equal(await ready, true);
		else await assert.rejects(ready, /execution failed/);
		assert.deepEqual(events.eventNames(), []);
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

test("a new project method enters discovery without reopening the project", {
	skip: !engine && "Requires the Enso engine and IDE",
	timeout: 150000,
}, async (t) => {
	const { createFixture } = await import("./fixture.mjs");
	const { openSession } = await import("./session.mjs");
	const { loadTooling, projectGraph, trackSource } = await import(
		"./graph.mjs"
	);
	const { replaceSource } = await import("./edit.mjs");
	const { discoverMethods } = await import("./discovery.mjs");
	const { setTimeout: delay } = await import("node:timers/promises");
	const fixture = await createFixture(engine);
	let session;
	t.after(async () => {
		try {
			await session?.close();
		} finally {
			await fixture.close();
		}
	});
	session = await openSession({ engine, project: fixture.project });

	const graph = await projectGraph(session.file.content, {
		graphId: session.rootId,
		revision: 0,
		types: session.types,
	});
	const hasMethod = () =>
		discoverMethods(session, graph, {
			graphId: graph.graphId,
			revision: 0,
			context: {
				kind: "append",
				producer: { nodeId: graph.nodes[0].id, portId: "result" },
			},
		}).components?.some((d) => d.name === "studio_rows");
	assert.equal(hasMethod(), false);
	const { file } = await loadTooling();
	const original = session.file.content;
	const parts = file.splitFileContents(original);
	const received = [];
	session.on("search/suggestionsDatabaseUpdates", (u) => {
		for (const change of u.updates)
			if (change.suggestion?.name === "studio_rows")
				received.push(change.suggestion.module);
	});
	const addMethod = async () =>
		replaceSource(
			session,
			await trackSource(
				file.combineFileParts({
					...parts,
					code: parts.code + "\nTable.studio_rows self = self.row_count\n",
				}),
			),
		);
	await addMethod();
	for (let i = 0; i < 60 && !hasMethod(); i++) await delay(100);
	assert.ok(received.length, "The raw engine never announced the method");
	assert.ok(hasMethod(), received.join(","));
	await replaceSource(session, original);
	for (let i = 0; i < 60 && hasMethod() !== false; i++) await delay(100);
	assert.equal(hasMethod(), false);
	await addMethod();
	for (let i = 0; i < 60 && !hasMethod(); i++) await delay(100);
	assert.equal(hasMethod(), true);
	// The engine reset is global. Use the production subscriber so exactly
	// one consumer can trigger a reset and own the rebuilt suggestion IDs.
	const batches = [];
	const off = session.on("search/suggestionsDatabaseUpdates", (batch) => {
		batches.push([
			batch.currentVersion,
			batch.updates.length,
			batch.updates[0]?.suggestion?.module,
		]);
	});
	try {
		const resync = session.refreshSuggestions();
		assert.equal(session.snapshot, undefined);
		await resync;
		for (let i = 0; i < 300 && !session.snapshot && session.refreshing; i++)
			await delay(100);
		assert.ok(
			session.snapshot,
			"Incomplete refresh. Received " + JSON.stringify(batches),
		);
		for (const module of ["Standard.Base.Data.Numbers", "local.Studio.Main"])
			assert.ok(
				session.snapshot?.entries.some(
					(e) =>
						e.suggestion.module === module &&
						e.suggestion.type === "method" &&
						(module === "local.Studio.Main"
							? e.suggestion.name === "studio_rows"
							: e.suggestion.selfType?.endsWith(".Number")),
				),
				module,
			);
		assert.ok(
			session.snapshot?.entries.some(
				(e) =>
					e.suggestion.module === "Standard.Table.Table" &&
					e.suggestion.name === "take",
			),
			"A refreshed index must include table methods",
		);
		assert.equal(hasMethod(), true);
		await replaceSource(session, original);
		for (let i = 0; i < 60 && hasMethod() !== false; i++) await delay(100);
		assert.equal(
			hasMethod(),
			false,
			"removed project method remains available: " + JSON.stringify(batches),
		);
	} finally {
		off();
	}
});

test("optional groups expire within one second and release the RPC, but never swallow startup failures", async (t) => {
	const { sendRpc } = await import("./session.mjs");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const pending = new Map();
	const read = (signal, execution) =>
		sendRpc(
			{ send() {} },
			pending,
			"runtime/getComponentGroups",
			{},
			signal,
			execution,
		);
	const abort = new AbortController();
	const cancelled = read(abort.signal);
	abort.abort(Error("closed"));
	await assert.rejects(cancelled, /closed/);
	await assert.rejects(
		read(
			new AbortController().signal,
			Promise.reject(Error("execution failed")),
		),
		/execution failed/,
	);
	const missing = read(new AbortController().signal);
	t.mock.timers.tick(1000);
	assert.deepEqual(
		await Promise.race([
			missing,
			new Promise((resolve) => setImmediate(() => resolve("still waiting"))),
		]),
		{ componentGroups: [] },
	);
	assert.equal(pending.size, 0);
});

test("optional groups fall back at the startup budget after main is ready", async (t) => {
	const { sendRpc } = await import("./session.mjs");
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const deadline = new AbortController(),
		caller = new AbortController();
	const pending = new Map();
	setTimeout(() => deadline.abort(Error("startup timeout")), 100000);
	t.mock.timers.tick(99500);
	const read = sendRpc(
		{ send() {} },
		pending,
		"runtime/getComponentGroups",
		{},
		AbortSignal.any([caller.signal, deadline.signal]),
		Promise.resolve(),
		undefined,
		deadline.signal,
	);
	t.mock.timers.tick(500);
	assert.deepEqual(await read, { componentGroups: [] });
	assert.equal(pending.size, 0);
});
