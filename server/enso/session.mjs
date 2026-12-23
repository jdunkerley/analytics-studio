import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { projectGraph, withTooling } from "./graph.mjs";

const host = "127.0.0.1";
async function freePort() {
	const server = createServer().listen(0, host);
	await once(server, "listening");
	const port = server.address().port;
	await new Promise((done) => server.close(done));
	return port;
}

async function tooling() {
	return withTooling(async (app) => {
		const { Doc } = await import(
			`${app}ydoc-shared/node_modules/yjs/dist/yjs.mjs`
		);
		const { WebsocketProvider } = await import(
			`${app}gui/node_modules/y-websocket/src/y-websocket.js`
		);
		const { YjsChannel } = await import(`${app}ydoc-channel/dist/index.js`);
		return { Doc, WebsocketProvider, YjsChannel };
	});
}
export function waitForMain(events, id, signal) {
	return new Promise((resolve, reject) => {
		const finish = ({ contextId }) => {
			if (contextId === id) {
				clear();
				resolve(true);
			}
		};
		const fail = ({ contextId }) => {
			if (contextId === id) {
				clear();
				reject(Error("Enso main execution failed."));
			}
		};
		const abort = () => {
			clear();
			reject(signal.reason);
		};
		function clear() {
			events.off("executionContext/executionComplete", finish);
			events.off("executionContext/executionFailed", fail);
			signal.removeEventListener("abort", abort);
		}
		signal.throwIfAborted();
		events.on("executionContext/executionComplete", finish);
		events.on("executionContext/executionFailed", fail);
		signal.addEventListener("abort", abort, { once: true });
	});
}
export async function duringStartup(pending, signal, execution) {
	signal.throwIfAborted();
	const interrupted = Promise.withResolvers();
	const abort = () => interrupted.reject(signal.reason);
	signal.addEventListener("abort", abort, { once: true });
	execution?.catch(interrupted.reject);
	try {
		return await Promise.race([pending, interrupted.promise]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}
export async function sendRpc(ws, pending, method, params, startup, execution) {
	const id = randomUUID();
	const response = Promise.withResolvers();
	const timer = setTimeout(
		() => response.reject(Error(`Enso request timed out: ${method}`)),
		30000,
	);
	pending.set(id, response);
	try {
		ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
		return startup
			? await duringStartup(response.promise, startup, execution)
			: await response.promise;
	} finally {
		clearTimeout(timer);
		pending.delete(id);
	}
}
export function initialSuggestions(initial, buffered) {
	const entries = new Map();
	let currentVersion = 0;
	function merge(batch) {
		if (batch.currentVersion < currentVersion) return;
		currentVersion = batch.currentVersion;
		for (const { id, suggestion, type } of batch.entries ?? batch.updates) {
			if (type === "Remove") entries.delete(id);
			else if (suggestion) entries.set(id, { id, suggestion });
		}
	}
	merge(initial);
	for (const batch of buffered) merge(batch);
	return {
		entries,
		merge,
		get currentVersion() {
			return currentVersion;
		},
	};
}
export async function openSession({ engine, project, signal }) {
	signal?.throwIfAborted();
	const port = await freePort(),
		rootId = randomUUID(),
		clientId = randomUUID();
	const { Doc, WebsocketProvider, YjsChannel } = await tooling();
	const ydocPort = await freePort();
	signal?.throwIfAborted();
	const child = spawn(
		engine,
		[
			"--server",
			"--root-id",
			rootId,
			"--project-id",
			randomUUID(),
			"--path",
			project,
			"--interface",
			host,
			"--rpc-port",
			String(port),
		],
		{
			windowsHide: true,
			stdio: ["pipe", "ignore", "ignore"],
			cwd: `${project}/..`,
			env: {
				...process.env,
				LANGUAGE_SERVER_YDOC_PORT: String(ydocPort),
				LANGUAGE_SERVER_YDOC_HOSTNAME: host,
			},
		},
	);
	const controller = new AbortController();
	const startup = AbortSignal.any([
		...(signal ? [signal] : []),
		controller.signal,
		AbortSignal.timeout(100000),
	]);
	let ws,
		provider,
		indexDoc,
		closed = false;
	child.stdin.on("error", () => {});
	const pending = new Map(),
		events = new EventEmitter();
	let starting = true,
		execution;
	const exited = new Promise((resolve) => child.once("close", resolve));
	function disconnect() {
		if (closed) return;
		closed = true;
		controller.abort(Error("Enso session closed."));
		for (const entry of pending.values())
			entry.reject(Error("Enso session closed."));
		events.emit("closed");
	}
	child.once("close", disconnect);
	const close = sessionCloser(child, exited, [
		disconnect,
		() => ws?.close(),
		() => provider?.destroy(),
		() => indexDoc?.destroy(),
	]);
	const on = (method, listener) => {
		events.on(method, listener);
		return () => events.off(method, listener);
	};
	async function request(method, params = {}) {
		if (closed) throw Error("Enso session closed.");
		return sendRpc(
			ws,
			pending,
			method,
			params,
			starting ? startup : undefined,
			execution,
		);
	}
	try {
		await once(child, "spawn");
		startup.throwIfAborted();
		indexDoc = new Doc();
		const params = {
			ls: `gui-rpc-${randomUUID()}`,
			data: `gui-data-${randomUUID()}`,
		};
		const attach = (doc, room) =>
			new WebsocketProvider(`ws://${host}:${ydocPort}/project`, room, doc, {
				params,
				disableBc: true,
				awareness: provider?.awareness,
			});
		ws = new YjsChannel(indexDoc, params.ls);

		ws.subscribe((data) => {
			const message = JSON.parse(data);
			if (message.method) {
				events.emit(message.method, message.params);
				return;
			}
			const call = pending.get(message.id);
			if (message.error) call?.reject(Error(message.error.message));
			else call?.resolve(message.result);
		});
		provider = attach(indexDoc, "index");
		await new Promise((resolve, reject) => {
			startup.addEventListener("abort", () => reject(startup.reason), {
				once: true,
			});
			provider.on("sync", (synced) => {
				if (synced) resolve();
			});
		});
		provider.on("connection-close", disconnect);
		await request("session/initProtocolConnection", { clientId });
		const updates = [];
		const stop = on("search/suggestionsDatabaseUpdates", (u) =>
			updates.push(u),
		);
		await request("capability/acquire", {
			method: "search/receivesSuggestionsDatabaseUpdates",
			registerOptions: {},
		});
		const { contents } = await request("file/read", {
			path: { rootId, segments: ["src", "Main.enso"] },
		});
		const file = { content: contents };
		const { nodes } = await projectGraph(contents, {
			graphId: rootId,
			revision: 0,
		});
		const { contextId } = await request("executionContext/create");
		const types = new Map();
		on("executionContext/expressionUpdates", (message) => {
			if (message.contextId === contextId)
				for (const u of message.updates)
					if (u.type?.length) types.set(u.expressionId, u.type);
		});
		const executionComplete = waitForMain(events, contextId, startup);
		execution = executionComplete;
		executionComplete.catch(() => {});
		const module = "local.Studio.Main";
		await request("executionContext/push", {
			contextId,
			stackItem: {
				type: "ExplicitCall",
				methodPointer: { module, definedOnType: module, name: "main" },
				positionalArgumentsExpressions: [],
			},
		});
		// Execution completion, type updates and suggestion batches can arrive
		// independently. The engine may need a recomputation on a cold start.
		const done = await Promise.race([
			executionComplete,
			delay(12000, false, { ref: false }),
		]);
		if (!done && !types.size)
			await request("executionContext/recompute", {
				contextId,
				invalidatedExpressions: "all",
			});
		await executionComplete;
		// Request the snapshot only after imports have executed. This engine
		// invalidates its index and delivers library entries as notifications.
		const initial = await request("search/getSuggestionsDatabase");
		const index = initialSuggestions(initial, updates);
		const { entries, merge } = index;
		let processed = updates.length;
		while (true) {
			startup.throwIfAborted();
			while (processed < updates.length) merge(updates[processed++]);
			if (
				nodes.every((n) => types.has(n.id)) &&
				[...entries.values()].some(
					(e) =>
						e.suggestion.module === "Standard.Table.Table" &&
						e.suggestion.type === "method",
				)
			)
				break;
			await delay(100, undefined, { signal: startup });
		}
		stop();
		starting = false;
		const snapshot = {
			currentVersion: index.currentVersion,
			entries: [...entries.values()],
		};
		return {
			pid: child.pid,
			get closed() {
				return closed;
			},
			request,
			close,
			on,
			snapshot,
			updates,
			rootId,
			clientId,
			file,
			contextId,
			types,
			executionComplete,
			indexDoc,
			attach,
		};
	} catch (error) {
		return failStartup(error, close);
	}
}

function forceEngine(child) {
	if (process.platform !== "win32") {
		if (!child.kill("SIGKILL")) throw Error("Engine termination failed.");
		return;
	}
	return new Promise((resolve, reject) => {
		execFile(
			"taskkill",
			["/T", "/F", "/PID", String(child.pid)],
			{
				windowsHide: true,
				timeout: 6000,
			},
			(error) => (error ? reject(error) : resolve()),
		);
	});
}

async function stopEngine(child, exited, force, waitMs) {
	if (!child.pid || child.exitCode !== null || child.signalCode) return;
	if (!child.stdin.writableEnded) child.stdin.end("\n");
	let grace;
	try {
		const stopped = exited.then(() => true);
		if (
			await Promise.race([
				stopped,
				new Promise((resolve) => {
					grace = setTimeout(resolve, waitMs, false);
				}),
			])
		)
			return;
		if (child.exitCode !== null || child.signalCode) return;
		await forceAndWait(child, exited, force, waitMs);
	} finally {
		clearTimeout(grace);
	}
}

export async function forceAndWait(child, exited, force, waitMs = 6000) {
	let deadline;
	try {
		await Promise.race([
			exited,
			Promise.resolve(force(child)).then(() => exited),
			new Promise((_, reject) => {
				deadline = setTimeout(
					() => reject(Error("Engine did not exit.")),
					waitMs,
				);
			}),
		]);
	} finally {
		clearTimeout(deadline);
	}
}

export function sessionCloser(
	child,
	exited,
	releases,
	{ force = forceEngine, waitMs = 6000 } = {},
) {
	const remaining = new Set(releases);
	let closing;
	function close() {
		closing ??= Promise.resolve()
			.then(shutdown)
			.catch((error) => {
				closing = undefined;
				throw error;
			});
		return closing;
	}
	async function shutdown() {
		const failures = [];
		for (const release of remaining) {
			try {
				await release();
				remaining.delete(release);
			} catch (error) {
				failures.push(error);
			}
		}
		try {
			await stopEngine(child, exited, force, waitMs);
		} catch (error) {
			throw Object.assign(
				new AggregateError([...failures, error], "Engine shutdown failed."),
				{ enginePending: true },
			);
		}
		if (failures.length)
			throw new AggregateError(failures, "Enso session cleanup failed.");
	}
	return close;
}

// Startup may fail before the caller receives a handle. Keep each layer
// responsible for its resources, including failures from inner layers.
export async function failStartup(error, close) {
	if (error?.enginePending) {
		const retry = error.retryCleanup;
		error.retryCleanup = async () => {
			await retry();
			await close();
		};
		throw error;
	}
	try {
		await close();
	} catch (cleanupError) {
		throw Object.assign(
			new AggregateError([error, cleanupError], "Enso startup cleanup failed."),
			{
				enginePending: cleanupError?.enginePending,
				async retryCleanup() {
					await error?.retryCleanup?.();
					await close();
				},
			},
		);
	}
	throw error;
}
