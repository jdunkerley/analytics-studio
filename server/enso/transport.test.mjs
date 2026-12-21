import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { projectRoutes } from "./transport.mjs";

test("local project routes isolate owners, cap bodies and never forward client paths", async (t) => {
	const release = Promise.withResolvers();
	const closing = Promise.withResolvers();
	let opened = 0,
		closed = 0;
	const routes = projectRoutes(async () => {
		opened++;
		return {
			read: () => ({ revision: 1 }),
			async close() {
				closed++;
				closing.resolve();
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
	assert.equal((await send("open", { path: "unexpected" })).status, 400);
	assert.equal((await send("open", { text: "x".repeat(70000) })).status, 413);
	assert.equal(opened, 0);
	const cancelled = { "x-studio-session": randomUUID() };
	assert.equal((await send("close", {}, cancelled)).status, 200);
	assert.equal((await send("open", {}, cancelled)).status, 409);
	assert.equal(opened, 0);
	assert.deepEqual(await (await send("open")).json(), { revision: 1 });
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
									? Object.assign(Error("busy"), { code: "EBUSY" })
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
		const server = createServer(routes).listen(0, "127.0.0.1");
		await once(server, "listening");
		t.after(() => server.close());
		const origin = "http://127.0.0.1:" + server.address().port;
		const send = (path, token) =>
			fetch(origin + "/" + path, {
				method: "POST",
				headers: {
					origin,
					"x-studio-session": token,
					"content-type": "application/json",
				},
				body: "{}",
			});
		const token = randomUUID();
		const pending = send("open", token);
		await started.promise;
		assert.equal((await send("close", token)).status, failed ? 503 : 200);
		assert.equal((await pending).status, 409);
		assert.equal(aborted, true);
		const next = randomUUID();
		assert.equal((await send("open", next)).status, 200);
		await send("close", next);
	});
