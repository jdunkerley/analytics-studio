import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { projectRoutes } from "./transport.mjs";

test("local project routes isolate owners, cap bodies and never forward client paths", async (t) => {
	const release = Promise.withResolvers();
	const closing = Promise.withResolvers();
	let edits = 0;
	const keys = [];
	let opened = 0,
		closed = 0;
	const routes = projectRoutes(async (_, key) => {
		keys.push(key);
		opened++;
		return {
			read: () => ({ revision: 1 }),
			status: ({ revision }) => ({ graph: { revision } }),
			commit() {
				if (!edits++)
					throw Object.assign(Error("restored"), {
						code: "ENSO_EDIT_REVERTED",
						previewFailed: true,
					});
				return { status: "committed" };
			},
			history() {
				return { status: "committed" };
			},
			discover: (request) => ({
				kind: "components",
				components: [request.context.producer.nodeId],
			}),
			async close() {
				closed++;
				closing.resolve();
				if (edits === 1) return;
				await release.promise;
			},
		};
	});
	const server = createServer(routes);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const origin = `http://127.0.0.1:${server.address().port}`;
	const token = randomUUID();
	function send(action, body = {}, headers = {}) {
		return fetch(`${origin}/${action}`, {
			method: "POST",
			headers: {
				origin,
				"content-type": "application/json",
				"x-studio-session": token,
				...headers,
			},
			body: JSON.stringify(body),
		});
	}
	assert.equal(
		(await send("open", {}, { origin: "https://example.org" })).status,
		403,
	);
	assert.equal((await send("open", { blank: "yes" })).status, 400);
	assert.equal(
		(await send("open", { blank: true, path: "unexpected" })).status,
		400,
	);
	assert.equal((await send("open", { path: "unexpected" })).status, 400);
	assert.equal((await send("open", { text: "x".repeat(70000) })).status, 413);
	assert.equal(opened, 0);
	const cancelled = { "x-studio-session": randomUUID() };
	assert.equal((await send("close", {}, cancelled)).status, 200);
	assert.equal((await send("open", {}, cancelled)).status, 409);
	assert.equal(opened, 0);
	assert.equal(
		(await send("open", {}, { "x-studio-project": "not-a-key" })).status,
		403,
	);
	const key = randomUUID();
	assert.deepEqual(
		await (await send("open", {}, { "x-studio-project": key })).json(),
		{ revision: 1 },
	);
	assert.deepEqual(keys, [key]);
	assert.deepEqual(await (await send("status", { revision: 1 })).json(), {
		graph: { revision: 1 },
	});
	assert.equal(
		(await send("status", {}, { "x-studio-session": randomUUID() })).status,
		409,
	);
	const edit = { graphId: "g", baseRevision: 1, commands: [] };
	assert.equal((await send("commit", { ...edit, path: "bad" })).status, 400);
	assert.equal((await send("commit", { ...edit, commands: null })).status, 400);
	assert.equal((await send("undo", edit)).status, 400);
	assert.equal((await send("redo", edit)).status, 400);
	const failed = await send("commit", edit);
	if (failed.status !== 200) release.resolve();
	const rejection = await failed.json();
	assert.equal(rejection.status, "rejected");
	assert.match(rejection.message, /ran.*preview/);
	assert.match(rejection.message, /may have run again/);
	assert.match(rejection.message, /external effects/i);
	assert.equal(closed, 0);
	assert.equal((await (await send("commit", edit)).json()).status, "committed");
	assert.equal(
		(await (await send("undo", { graphId: "g", baseRevision: 2 })).json())
			.status,
		"committed",
	);
	const query = {
		graphId: "g",
		revision: 1,
		context: { kind: "append", producer: { nodeId: "n", portId: "result" } },
	};
	const controls = {
		key: "join",
		feeds: [{ name: "right", nodeId: "lookup" }],
	};
	assert.equal((await send("discover", { ...query, controls })).status, 200);
	assert.equal(
		(
			await send("discover", {
				...query,
				controls: { ...controls, draftName: "filtered" },
			})
		).status,
		200,
	);
	for (const invalid of [
		{ ...controls, draftName: 42 },
		{ ...controls, expression: "bad" },
		{ ...controls, feeds: [null] },
		{ ...controls, feeds: [{ name: "left", nodeId: "1", code: "x" }] },
	]) {
		assert.equal(
			(await send("discover", { ...query, controls: invalid })).status,
			400,
		);
	}
	assert.equal(
		(await send("discover", { ...query, controls, search: { text: "x" } }))
			.status,
		400,
	);
	assert.equal((await send("discover", { ...query, path: "bad" })).status, 400);
	assert.equal(
		(
			await send("discover", {
				...query,
				context: { ...query.context, kind: "targets" },
			})
		).status,
		200,
	);
	assert.equal(
		(
			await send("discover", {
				...query,
				search: { text: "take", version: 1, offset: 0 },
			})
		).status,
		200,
	);
	assert.equal(
		(
			await send("discover", {
				...query,
				search: { text: "take", path: "bad" },
			})
		).status,
		400,
	);
	assert.deepEqual(await (await send("discover", query)).json(), {
		kind: "components",
		components: ["n"],
	});
	assert.equal(
		(await send("open", {}, { "x-studio-session": randomUUID() })).status,
		409,
	);
	assert.equal(opened, 1);
	const first = send("close");
	await closing.promise;
	const second = send("close");
	try {
		assert.equal((await send("read")).status, 409);
	} finally {
		release.resolve();
		await Promise.all([first, second]);
	}
	assert.equal(closed, 1);
});
for (const failed of [false, true])
	test(`closing during startup releases the owner (cleanup failure: ${failed})`, async (t) => {
		const started = Promise.withResolvers();
		let aborted = false;
		let retries = 0;
		const routes = projectRoutes(async (signal) => {
			if (!started.signal) {
				started.signal = true;
				started.resolve();
				await new Promise((_, reject) => {
					signal?.addEventListener(
						"abort",
						() => {
							aborted = signal.aborted;
							reject(
								failed
									? Object.assign(Error("busy"), {
											code: "EBUSY",
											retryCleanup: async () => {
												retries++;
											},
										})
									: signal.reason,
							);
						},
						{
							once: true,
						},
					);
					setTimeout(() => reject(Error("late")), 1500).unref();
				});
			}
			return { read: () => ({ ok: true }), close() {} };
		});
		const send = await serve(t, routes);
		const token = randomUUID();
		const pending = send("open", token);
		await started.promise;
		assert.equal((await send("close", token)).status, failed ? 503 : 200);
		assert.equal((await pending).status, 409);
		assert.equal(aborted, true);
		const next = randomUUID();
		assert.equal((await send("open", next)).status, 200);
		assert.equal(retries, failed ? 1 : 0);
		await send("close", next);
	});

test("a replacement must finish failed cleanup before starting another project", async (t) => {
	let opens = 0,
		attempts = 0;
	const routes = projectRoutes(async () => {
		opens++;
		return {
			read: () => ({}),
			async close() {
				if (++attempts < 3)
					throw Object.assign(Error("busy"), { code: "EBUSY" });
			},
		};
	});
	const send = await serve(t, routes);
	const token = randomUUID();
	assert.equal((await send("open", token)).status, 200);
	assert.equal((await send("close", token)).status, 503);
	assert.equal((await send("open", randomUUID())).status, 503);
	assert.equal(opens, 1);
	assert.equal((await send("open", randomUUID())).status, 200);
	assert.equal(attempts, 3);
	assert.equal(opens, 2);
	await routes.close();
	assert.equal((await send("open", randomUUID())).status, 503);
});

test("reopening during the idle retry cannot rearm it", async (t) => {
	const retry = Promise.withResolvers();
	const joined = Promise.withResolvers();
	let attempts = 0;
	const routes = projectRoutes(async () => ({
		read: () => ({}),
		async close() {
			if (++attempts === 1) throw Error("busy");
			if (attempts === 2) await retry.promise;
		},
	}));
	const replacement = randomUUID();
	const send = await serve(t, (req, res) => {
		if (req.headers["x-studio-session"] === replacement)
			req.once("end", () => setImmediate(joined.resolve));
		return routes(req, res);
	});
	t.mock.timers.enable({ apis: ["setTimeout"] });
	assert.equal((await send("open", randomUUID())).status, 200);
	t.mock.timers.tick(15 * 60 * 1000);
	await new Promise((resolve) => setImmediate(resolve));
	t.mock.timers.tick(10000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(attempts, 2);
	const reopening = send("open", replacement);
	await joined.promise;
	retry.reject(Error("still busy"));
	assert.equal((await reopening).status, 503);
	t.mock.timers.tick(60000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(attempts, 2);
	await routes.close();
	assert.equal(attempts, 3);
});

for (const persistent of [false, true])
	test(`background cleanup retries once without a new open (persistent: ${persistent})`, async (t) => {
		let attempts = 0;
		const routes = projectRoutes(async () => ({
			read: () => ({}),
			async close() {
				if (++attempts === 1 || (persistent && attempts === 2))
					throw Error("busy");
			},
		}));
		const send = await serve(t, routes);
		const token = randomUUID();
		assert.equal((await send("open", token)).status, 200);
		t.mock.timers.enable({ apis: ["setTimeout"] });
		assert.equal((await send("close", token)).status, 503);
		assert.equal(attempts, 1);
		t.mock.timers.tick(10000);
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(attempts, 2);
		t.mock.timers.tick(60000);
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(attempts, 2);
		await routes.close();
		assert.equal(attempts, persistent ? 3 : 2);
	});

test("idle background cleanup retries after the owner leaves and never closes a replacement", async (t) => {
	const attempts = [0, 0];
	let next = 0;
	const routes = projectRoutes(async () => {
		const id = next++;
		return {
			read: () => ({}),
			async close() {
				if (++attempts[id] === 1 && id === 0) throw Error("busy");
			},
		};
	});
	const send = await serve(t, routes);
	t.mock.timers.enable({ apis: ["setTimeout"] });
	assert.equal((await send("open", randomUUID())).status, 200);
	t.mock.timers.tick(15 * 60 * 1000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(attempts, [1, 0]);
	assert.equal((await send("open", randomUUID())).status, 200);
	t.mock.timers.tick(10000);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(attempts, [2, 0]);
	await routes.close();
	assert.deepEqual(attempts, [2, 1]);
});

async function serve(t, routes) {
	const server = createServer(routes).listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const origin = "http://127.0.0.1:" + server.address().port;
	const send = (path, token, body = {}, signal) =>
		fetch(origin + "/" + path, {
			method: "POST",
			headers: {
				origin,
				"x-studio-session": token,
				"content-type": "application/json",
			},
			body: JSON.stringify(body),
			signal,
		});
	return send;
}

test("provider failure still stops the engine and permits replacement", async (t) => {
	const { spawn } = await import("node:child_process");
	const { sessionCloser } = await import("./session.mjs");
	const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], {
		windowsHide: true,
		stdio: ["pipe", "ignore", "ignore"],
	});
	t.after(() => {
		if (child.exitCode === null) child.kill();
	});
	const exited = once(child, "close");
	await once(child, "spawn");
	let attempts = 0;
	let destroyed = 0;
	const close = sessionCloser(child, exited, [
		() => {
			if (++attempts === 1) throw Error("provider failed");
		},
		() => {
			destroyed++;
		},
	]);
	let first = true;
	const routes = projectRoutes(async () => {
		const cleanup = first ? close : async () => {};
		first = false;
		return { read: () => ({}), close: cleanup };
	});
	const send = await serve(t, routes);
	const token = randomUUID();
	assert.equal((await send("open", token)).status, 200);
	assert.equal((await send("close", token)).status, 503);
	assert.equal(child.exitCode, 0);
	assert.equal(destroyed, 1);
	assert.equal((await send("open", randomUUID())).status, 200);
	assert.equal(attempts, 2);
	assert.equal(destroyed, 1);
	await routes.close();
});

test("failed startup preserves both session and fixture cleanup before replacement", async (t) => {
	const { failStartup } = await import("./session.mjs");
	let opens = 0,
		session = 0,
		fixture = 0;
	const routes = projectRoutes(async () => {
		if (++opens > 1) return { read: () => ({}), close() {} };
		try {
			await failStartup(Error("startup"), async () => {
				if (++session < 3) throw Error("provider");
			});
		} catch (error) {
			await failStartup(error, async () => {
				if (++fixture === 1) throw Error("busy");
			});
		}
	});
	const send = await serve(t, routes);
	assert.equal((await send("open", randomUUID())).status, 503);
	assert.equal((await send("open", randomUUID())).status, 503);
	assert.equal(opens, 1);
	assert.equal((await send("open", randomUUID())).status, 200);
	assert.equal(session, 3);
	assert.equal(fixture, 2);
	await routes.close();
});

test("a fixture-only retry cannot replace outstanding project cleanup", async (t) => {
	let opens = 0,
		provider = 0,
		fixture = 0;
	async function removeFixture() {
		if (++fixture <= 2)
			throw Object.assign(Error("busy"), { retryCleanup: removeFixture });
	}
	const routes = projectRoutes(async () => {
		if (++opens > 1) return { read: () => ({}), close() {} };
		return {
			read: () => ({}),
			async close() {
				try {
					if (++provider <= 3) throw Error("provider");
				} finally {
					await removeFixture();
				}
			},
		};
	});
	const send = await serve(t, routes);
	const token = randomUUID();
	assert.equal((await send("open", token)).status, 200);
	assert.equal((await send("close", token)).status, 503);
	assert.equal((await send("open", randomUUID())).status, 503);
	assert.equal((await send("open", randomUUID())).status, 503);
	assert.equal(opens, 1);
	assert.equal((await send("open", randomUUID())).status, 200);
	assert.equal(provider, 4);
	assert.equal(fixture, 4);
	assert.equal(opens, 2);
	await routes.close();
});

test("failed force and missing exit keep the fixture until a replacement retries", {
	timeout: 5000,
}, async (t) => {
	const { spawn } = await import("node:child_process");
	const { sessionCloser } = await import("./session.mjs");
	const { closeProject } = await import("./project.mjs");
	const log = t.mock.method(console, "error", () => {});
	const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
		windowsHide: true,
	});
	t.after(() => child.kill());
	const exited = once(child, "close");
	await once(child, "spawn");
	let attempts = 0,
		removed = 0,
		opens = 0;
	const close = sessionCloser(child, exited, [], {
		waitMs: 400,
		async force() {
			if (++attempts === 1) throw Error("termination denied");
			if (attempts === 3) child.kill("SIGKILL");
		},
	});
	const routes = projectRoutes(async () => {
		if (++opens > 1) return { read: () => ({}), close() {} };
		return {
			read: () => ({}),
			close: () =>
				closeProject(
					undefined,
					{ close },
					{
						project: "retained/Studio",
						close() {
							removed++;
						},
					},
				),
		};
	});
	const send = await serve(t, routes);
	const key = randomUUID();
	assert.equal((await send("open", key)).status, 200);
	assert.equal((await send("close", key)).status, 503);
	assert.equal(attempts, 1);
	assert.equal((await send("open", randomUUID())).status, 503);
	assert.equal(removed, 0);
	assert.ok(log.mock.calls.some((c) => c.arguments.includes("retained")));
	assert.equal(opens, 1);
	assert.equal((await send("open", randomUUID())).status, 200);
	assert.equal(removed, 1);
	assert.equal(attempts, 3);
	await routes.close();
});

test("a failed launcher kill retains the directory and retries before replacement", {
	timeout: 15000,
}, async (t) => {
	const { ChildProcess } = await import("node:child_process");
	const { createFixture } = await import("./fixture.mjs");
	const { access } = await import("node:fs/promises");
	const { dirname } = await import("node:path");
	const log = t.mock.method(console, "error", () => {});
	const spawn = ChildProcess.prototype.spawn;
	let attempts = 0,
		opens = 0,
		dir,
		kill;
	const started = Promise.withResolvers();
	t.mock.method(
		ChildProcess.prototype,
		"spawn",
		function (options) {
			dir = dirname(options.args.at(-1));
			options.args = [process.execPath, "-e", "setTimeout(()=>{},20000)"];
			kill = this.kill.bind(this);
			this.kill = (signal) => {
				if (++attempts === 1) return false;
				if (attempts === 2) return true;
				return kill(signal);
			};
			this.once("spawn", started.resolve);
			return spawn.call(this, options);
		},
		{ times: 1 },
	);
	t.after(async () => {
		kill?.("SIGKILL");
		await routes.close();
	});
	const routes = projectRoutes(async (signal) => {
		if (++opens === 1) await createFixture(process.execPath, signal);
		return { read: () => ({}), close() {} };
	});
	const send = await serve(t, routes);
	const token = randomUUID();
	const opening = send("open", token);
	await started.promise;
	assert.equal((await send("close", token)).status, 503);
	assert.equal((await opening).status, 409);
	await access(dir);
	assert.ok(log.mock.calls.some((c) => c.arguments.includes(dir)));
	assert.equal((await send("open", randomUUID())).status, 503);
	await access(dir);
	assert.equal(opens, 1);
	assert.equal((await send("open", randomUUID())).status, 200);
	await assert.rejects(access(dir), { code: "ENOENT" });
	assert.equal(attempts, 3);
	await routes.close();
});

test("discovery rejects disconnected sessions and releases ownership", async (t) => {
	let disconnected = false,
		reads = 0,
		closed = 0;
	const routes = projectRoutes(async () => ({
		get disconnected() {
			return disconnected;
		},
		read: () => ({}),
		discover() {
			reads++;
			disconnected = true;
			return {};
		},
		async close() {
			closed++;
		},
	}));
	const server = createServer(routes);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => {
		server.close();
		await routes.close();
	});
	const origin = `http://127.0.0.1:${server.address().port}`;
	const token = randomUUID();
	const send = (action, body = {}, owner = token) =>
		fetch(origin + "/" + action, {
			method: "POST",
			headers: {
				origin,
				"content-type": "application/json",
				"x-studio-session": owner,
			},
			body: JSON.stringify(body),
		});
	assert.equal((await send("open")).status, 200);
	disconnected = true;
	assert.equal(
		(
			await send("discover", {
				graphId: "g",
				revision: 1,
				context: { kind: "append", producer: { nodeId: "n", portId: "out" } },
			})
		).status,
		409,
	);
	assert.equal(reads, 0);
	assert.equal(closed, 1);
	disconnected = false;
	const next = randomUUID();
	assert.equal((await send("open", {}, next)).status, 200);
	assert.equal(
		(
			await send(
				"discover",
				{
					graphId: "g",
					revision: 1,
					context: { kind: "append", producer: { nodeId: "n", portId: "out" } },
				},
				next,
			)
		).status,
		409,
	);
	assert.equal(closed, 2);
});

test("temporary project storage isolates keys and evicts the least recently edited", async () => {
	const { temporaryProjects } = await import("./project.mjs");
	const open = temporaryProjects(async (_signal, source, save) => ({
		source,
		save,
	}));
	const { signal } = new AbortController();
	for (let i = 0; i < 8; i++) (await open(signal, i)).save(String(i));
	const first = await open(signal, 0);
	assert.equal(first.source, "0");
	first.save("new");
	(await open(signal, 8)).save("ninth");
	assert.equal((await open(signal, 1)).source, undefined);
	assert.equal((await open(signal, 0)).source, "new");
	assert.equal((await open(signal, 8)).source, "ninth");
	const controller = new AbortController();
	const closing = await open(controller.signal, 0);
	controller.abort();
	// An edit can finish saving while its session closes.
	closing.save("closing");
	assert.equal(open.saved(0), "closing");
	const next = await open(signal, 0);
	assert.equal(next.source, "closing");
	next.save("new");
	// Once another session opens, a late save must not replace its Code.
	closing.save("lost");
	assert.equal(open.saved(0), "new");
	assert.equal((await open(signal, 0)).source, "new");
	assert.equal(open.saved(1), undefined);
});

test("project diagnostics distinguish startup failures without reporting user text", async () => {
	const { failureStage } = await import("./transport.mjs");
	assert.equal(
		failureStage(Error("Enso visualization timed out.")),
		"visualization timeout",
	);
	assert.equal(
		failureStage(Error("Incomplete initial suggestion stream.")),
		"initial suggestions",
	);
	assert.equal(
		failureStage(Error("custom expression with private values")),
		"",
	);
});

test("saved Code can be read after a failed open without starting the project", async (t) => {
	const key = randomUUID();
	let opens = 0;
	const routes = projectRoutes(
		async () => {
			if (++opens === 1) throw Error("engine");
			return { read: () => ({}), close() {} };
		},
		async (requested) => (requested === key ? "main = 1" : undefined),
	);
	t.mock.method(console, "error", () => {});
	const server = createServer(routes).listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const origin = "http://127.0.0.1:" + server.address().port;
	const send = (path, project = key, headers = {}, body = "{}") =>
		fetch(origin + "/" + path, {
			method: "POST",
			headers: {
				origin,
				"x-studio-session": randomUUID(),
				"x-studio-project": project,
				"content-type": "application/json",
				...headers,
			},
			body,
		});
	assert.equal((await send("open")).status, 503);
	const saved = await send("source");
	assert.equal(saved.status, 200);
	assert.deepEqual(await saved.json(), { source: "main = 1" });
	assert.deepEqual(await (await send("source", randomUUID())).json(), {});
	assert.equal(
		(await send("source", key, { origin: "https://example.org" })).status,
		403,
	);
	assert.equal((await send("source", key, {}, '{"path":"x"}')).status, 400);
	assert.equal(opens, 1);
	// A live owner cannot block recovery and is not disturbed by it.
	const owner = { "x-studio-session": randomUUID() };
	assert.equal((await send("open", key, owner)).status, 200);
	assert.equal((await send("read")).status, 409);
	assert.equal((await send("source")).status, 200);
	assert.equal((await send("read", key, owner)).status, 200);
	assert.equal(opens, 2);
	await routes.close();
});

test("abandoned widget HTTP requests release their resolver without closing the owner", {
	timeout: 4000,
}, async (t) => {
	const start = Promise.withResolvers(),
		done = Promise.withResolvers();
	const routes = projectRoutes(async () => ({
		read: () => ({}),
		discover: async (_, signal) => {
			start.resolve(signal);
			await done.promise;
			return { kind: "conflict" };
		},
		close: async () => {},
	}));
	const send = await serve(t, routes),
		token = randomUUID();
	t.after(() => routes.close());
	await send("open", token);
	const abort = new AbortController();
	const pending = send(
		"discover",
		token,
		{
			graphId: "g",
			revision: 1,
			context: { kind: "append", producer: { nodeId: "n", portId: "result" } },
			controls: { key: "take", feeds: [] },
		},
		abort.signal,
	).catch(() => {});
	try {
		const signal = await start.promise;
		abort.abort();
		assert.ok(signal);
		if (!signal.aborted) await once(signal, "abort");
		assert.equal((await send("status", token)).status, 200);
	} finally {
		done.resolve();
		await pending;
	}
});
test("status reports the current control generation", async (t) => {
	const routes = projectRoutes(async () => ({
		read: () => ({}),
		controlVersion: "ready:7",
		close: async () => {},
	}));
	const send = await serve(t, routes),
		token = randomUUID();
	t.after(() => routes.close());
	await send("open", token);
	assert.equal(
		(await (await send("status", token)).json()).controlVersion,
		"ready:7",
	);
});
test("CSV commit keeps ownership and separate byte and edit limits", async (t) => {
	const token = randomUUID(),
		key = randomUUID();
	const commits = [];
	const routes = projectRoutes(async () => ({
		read: () => ({}),
		close: async () => {},
		commit: (edit, file) => {
			commits.push({ edit, file });
			return { status: "committed" };
		},
	}));
	const server = createServer(routes);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => {
		await routes.close();
		server.close();
	});
	const origin = "http://127.0.0.1:" + server.address().port;
	const headers = {
		origin,
		"x-studio-session": token,
		"x-studio-project": key,
	};
	const edit = {
		graphId: "g",
		baseRevision: 0,
		commands: [{ kind: "create", values: ["selected.csv"] }],
	};
	const csv = Buffer.from("SKU,Name\n" + "1,Bean\n".repeat(9800));
	async function post(bytes, meta = {}, extra = {}) {
		const line = JSON.stringify({
			edit,
			index: 0,
			name: "selected.csv",
			...meta,
		});
		return (
			await fetch(origin + "/commit", {
				method: "POST",
				headers: {
					...headers,
					"content-type": "application/octet-stream",
					...extra,
				},
				body: Buffer.concat([Buffer.from(line + "\n"), bytes]),
			})
		).status;
	}
	assert.equal(
		(
			await fetch(origin + "/open", {
				method: "POST",
				headers: { ...headers, "content-type": "application/json" },
				body: "{}",
			})
		).status,
		200,
	);
	assert.equal(await post(csv), 200);
	assert.deepEqual(commits, [
		{ edit, file: { index: 0, name: "selected.csv", bytes: csv } },
	]);
	assert.equal(await post(csv, {}, { "x-studio-session": randomUUID() }), 409);
	assert.equal(await post(csv, {}, { "x-studio-project": randomUUID() }), 409);
	assert.equal(await post(csv, { index: -1 }), 400);
	assert.equal(await post(csv, { name: "x".repeat(70000) }), 413);
	assert.equal(await post(Buffer.alloc(5 * 1024 * 1024 + 1)), 413);
	assert.equal(commits.length, 1);
});

test("blank opens reach temporary projects only when editing is enabled", async (t) => {
	const { temporaryProjects } = await import("./project.mjs");
	for (const editable of [false, true]) {
		const received = [];
		const routes = projectRoutes(
			temporaryProjects(async (_signal, _saved, _save, blank) => {
				received.push(blank);
				return { read: () => ({}), close: async () => {} };
			}),
			undefined,
			editable,
		);
		const server = createServer(routes);
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		t.after(async () => {
			server.close();
			await routes.close();
		});
		const origin = `http://127.0.0.1:${server.address().port}`;
		const response = await fetch(origin + "/open", {
			method: "POST",
			headers: {
				origin,
				"content-type": "application/json",
				"x-studio-session": randomUUID(),
			},
			body: JSON.stringify({ blank: true }),
		});
		assert.equal(response.status, editable ? 200 : 400);
		assert.deepEqual(received, editable ? [true] : []);
	}
});

test("an engine lost during a control query releases the project", async (t) => {
	let closed = 0;
	const project = {
		disconnected: false,
		read: () => ({}),
		async discover() {
			project.disconnected = true;
			return { kind: "unavailable", message: "Argument controls unavailable." };
		},
		close: async () => {
			closed++;
		},
	};
	const routes = projectRoutes(async () => project);
	const server = createServer(routes);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(async () => {
		server.close();
		await routes.close();
	});
	const origin = "http://127.0.0.1:" + server.address().port;
	const token = randomUUID();
	const send = (path, body) =>
		fetch(origin + path, {
			method: "POST",
			headers: {
				origin,
				"content-type": "application/json",
				"x-studio-session": token,
			},
			body: JSON.stringify(body),
		});
	assert.equal((await send("/open", {})).status, 200);
	const response = await send("/discover", {
		graphId: "g",
		revision: 0,
		context: { kind: "append", producer: { nodeId: "n", portId: "result" } },
		controls: { key: "join", feeds: [] },
	});
	assert.equal(response.status, 409);
	assert.equal(closed, 1);
});
