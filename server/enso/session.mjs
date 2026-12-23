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
export async function sendRpc(
	ws,
	pending,
	method,
	params,
	startup,
	execution,
	onReply,
) {
	const id = randomUUID();
	const response = Promise.withResolvers();
	const timer = setTimeout(
		() => response.reject(Error(`Enso request timed out: ${method}`)),
		30000,
	);
	pending.set(id, {
		...response,
		resolve(value) {
			onReply?.(value);
			response.resolve(value);
		},
	});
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
function patchFields(source, changes) {
	const result = { ...source };
	for (const [field, patch] of Object.entries(changes)) {
		if (patch?.tag === "Set") result[field] = patch.value;
		else if (patch?.tag === "Remove") delete result[field];
	}
	return result;
}
function modify(source, changes) {
	const next = patchFields(source, changes);
	if (changes.arguments != null && !Array.isArray(changes.arguments)) return;
	if (changes.arguments?.length) {
		const args = [...(source.arguments ?? [])];
		for (const change of changes.arguments) {
			const i = change?.index;
			if (!Number.isInteger(i) || i < 0 || i > args.length) return;
			if (change.type === "Add") {
				if (typeof change.argument?.name !== "string") return;
				args.splice(i, 0, change.argument);
			} else if (!args[i]) return;
			else if (change.type === "Remove") args.splice(i, 1);
			else if (change.type === "Modify") args[i] = patchFields(args[i], change);
			else return;
		}
		next.arguments = args;
	}
	return next;
}
// An empty version-zero streaming reply has no baseline. Its first notification
// establishes one, including on engines that keep a running counter.
// The version may advance once per change, or once for a whole batch.
function gap(baseline, batch, entries) {
	if (
		!Number.isSafeInteger(batch?.currentVersion) ||
		!Array.isArray(batch.updates)
	)
		return true;
	if (baseline === undefined || batch.currentVersion <= baseline + 1)
		return false;
	if (batch.currentVersion > baseline + batch.updates.length) return true;
	// Project batches may add and then modify the same entry.
	let increments = 0;
	const introduced = new Set();
	for (const change of batch.updates) {
		// The engine attaches reexports to new methods without advancing the version.
		if (
			!(
				change?.type === "Modify" &&
				introduced.has(change.id) &&
				"reexport" in change &&
				Object.keys(change).length === 3
			)
		)
			increments++;
		if (
			change?.type === "Add" &&
			change.suggestion?.module === "local.Studio.Main"
		)
			introduced.add(change.id);
		else if (
			!introduced.has(change?.id) &&
			entries.get(change?.id)?.suggestion.module !== "local.Studio.Main"
		)
			return true;
	}
	return batch.currentVersion > baseline + increments;
}
function validFields(s) {
	return (
		(s.reexports == null ||
			(Array.isArray(s.reexports) &&
				s.reexports.every((v) => typeof v === "string"))) &&
		(s.parentType == null || typeof s.parentType === "string") &&
		(!s.arguments ||
			(Array.isArray(s.arguments) &&
				s.arguments.every(
					(a) =>
						typeof a?.name === "string" &&
						(a.reprType === undefined || typeof a.reprType === "string") &&
						(a.defaultValue == null || typeof a.defaultValue === "string") &&
						(a.tagValues == null ||
							(Array.isArray(a.tagValues) &&
								a.tagValues.every((v) => typeof v === "string"))),
				))) &&
		(s.type !== "method" || Array.isArray(s.arguments))
	);
}
export function initialSuggestions(
	initial,
	buffered,
	covered = buffered.length,
) {
	const entries = new Map();
	let baseline;
	const hasGap = (batch) => gap(baseline, batch, entries);
	let currentVersion = 0,
		invalid =
			!Number.isSafeInteger(initial.currentVersion) ||
			initial.currentVersion < 0 ||
			!Array.isArray(initial.entries);
	let held;
	function library(batch) {
		return (
			batch.updates?.length &&
			batch.updates.every(
				(u) =>
					u?.type === "Add" &&
					typeof u.suggestion?.module === "string" &&
					u.suggestion.module.startsWith("Standard."),
			)
		);
	}
	function projectBatch(batch) {
		return (
			batch.updates?.length &&
			batch.updates.every((u) =>
				u?.type === "Add"
					? u.suggestion?.module === "local.Studio.Main"
					: u?.type === "Modify" || u?.type === "Remove",
			) &&
			!gap(baseline + 1, batch, entries)
		);
	}
	function merge(batch, rebuilding = false) {
		if (invalid) return;
		// After an empty reset a library and the local module can both report
		// the final version. Reconcile only when both increments are accounted for.
		if (held) {
			const other = held;
			held = undefined;
			const [local, lib] = library(other) ? [batch, other] : [other, batch];
			if (
				other.currentVersion !== batch.currentVersion ||
				!library(lib) ||
				!projectBatch(local)
			) {
				invalid = true;
				return;
			}
			merge({ ...local, currentVersion: local.currentVersion - 1 });
			merge(lib);
			return;
		}
		if (
			rebuilding &&
			hasGap(batch) &&
			(library(batch) || projectBatch(batch))
		) {
			held = batch;
			return;
		}
		if (batch !== initial && hasGap(batch)) {
			invalid = true;
			return;
		}
		if (batch.currentVersion < currentVersion) return;
		currentVersion = batch.currentVersion;
		if (batch !== initial || initial.entries.length || currentVersion !== 0)
			baseline = currentVersion;
		for (const change of batch.entries ?? batch.updates) {
			if (!Number.isSafeInteger(change?.id)) {
				invalid = true;
				return;
			}
			const { id, suggestion, type } = change;
			if (type === "Remove") entries.delete(id);
			else if (
				(batch === initial || type === "Add") &&
				suggestion &&
				validFields(suggestion)
			)
				entries.set(id, { id, suggestion });
			else if (type === "Modify") {
				if (!entries.has(id)) {
					invalid = true;
					continue;
				}
				const updated = modify(entries.get(id).suggestion, change);
				if (updated && validFields(updated))
					entries.set(id, { id, suggestion: updated });
				else invalid = true;
			} else invalid = true;
		}
	}
	merge(initial);
	// A populated snapshot covers notifications through its version.
	// An empty streaming reply still needs its same-version library batches.
	for (const [position, batch] of buffered.entries()) {
		if (invalid) break;
		if (
			position >= covered ||
			!initial.entries.length ||
			batch.currentVersion > initial.currentVersion
		)
			merge(batch, !initial.entries.length);
	}
	return {
		get pendingVersion() {
			return held?.currentVersion;
		},
		entries,
		hasGap,
		merge,
		get invalid() {
			return invalid;
		},
		get currentVersion() {
			return currentVersion;
		},
	};
}
// A streamed reset has no completion event. Wait for the project and the
// receiver families the example exposes, regardless of notification order.
function suggestionsReady(entries, needsTable = true) {
	let project = false,
		number = !needsTable,
		table = !needsTable;
	for (const { suggestion: s } of entries.values()) {
		if (s.type !== "method" || s.fromCatalogue) continue;
		if (s.module === "local.Studio.Main" && s.name === "main") project = true;
		if (
			s.module === "Standard.Base.Data.Numbers" &&
			s.selfType === "Standard.Base.Data.Numbers.Number"
		)
			number = true;
		if (s.module === "Standard.Table.Table" && s.name === "take") table = true;
		if (project && number && table) return true;
	}
	return false;
}
// Equal-version notifications can contain distinct changes. When versions
// jump, never offer a partial index to discovery or commit validation.
export function liveSuggestions(index, load) {
	let rebuildingUntil = 0;
	let minimumVersion = 0;
	function ready() {
		return (
			index.currentVersion >= minimumVersion &&
			index.pendingVersion === undefined &&
			suggestionsReady(index.entries)
		);
	}
	let timer;
	let retried = false;
	function armRecovery() {
		clearTimeout(timer);
		if (failed || index.pendingVersion === undefined || retried) return;
		timer = setTimeout(() => {
			retried = true;
			void refresh(index.pendingVersion);
		}, 1000);
		timer.unref?.();
	}
	let queued,
		failed = false;
	async function receive(batch) {
		if (
			!Number.isSafeInteger(batch?.currentVersion) ||
			!Array.isArray(batch.updates)
		) {
			failed = true;
			return;
		}
		if (failed) return;
		if (queued) {
			queued.push(batch);
			return;
		}
		// Enso increments once per library batch but per change in a local
		// module tree. A library batch cannot account for skipped versions.
		if (rebuildingUntil && Date.now() >= rebuildingUntil) {
			failed = true;
			return;
		}
		if (rebuildingUntil) {
			const minimum = Math.max(index.pendingVersion ?? 0, batch.currentVersion);
			index.merge(batch, true);
			if (index.invalid) {
				if (retried) {
					failed = true;
					return;
				}
				retried = true;
				return refresh(minimum);
			}
			armRecovery();
			if (ready()) rebuildingUntil = 0;
			return;
		}
		if (!index.hasGap(batch)) {
			index.merge(batch);
			if (!index.invalid) return;
			if (
				!batch.updates.some(
					(u) =>
						u?.type === "Modify" &&
						Number.isSafeInteger(u.id) &&
						!index.entries.has(u.id),
				)
			)
				return;
		}
		retried = false;
		return refresh(batch.currentVersion);
	}
	async function refresh(minimum) {
		clearTimeout(timer);
		minimum = Math.max(minimum, minimumVersion);
		try {
			for (let attempt = 0; attempt < 2; attempt++) {
				queued = [];
				const boundary = replyBoundary(queued);
				const fresh = await load(boundary.dispatch);
				if (failed) return;
				const stale = fresh.entries.length && fresh.currentVersion < minimum;
				const candidate = initialSuggestions(fresh, queued, boundary.covered);
				if (stale || candidate.invalid) {
					for (const update of queued)
						minimum = Math.max(minimum, update.currentVersion);
					continue;
				}
				index = candidate;
				// Only the engine's explicit version-zero reset restarts its counter.
				minimumVersion =
					!fresh.entries.length && fresh.currentVersion !== 0 ? minimum : 0;
				rebuildingUntil =
					!fresh.entries.length && !ready() ? Date.now() + 30000 : 0;
				armRecovery();
				return;
			}
			failed = true;
		} catch {
			failed = true;
		} finally {
			queued = undefined;
		}
	}
	return {
		receive,
		refresh() {
			if (failed || queued) throw Error("Suggestions unavailable");
			retried = false;
			return refresh(index.currentVersion);
		},
		stop() {
			failed = true;
			clearTimeout(timer);
		},
		get refreshing() {
			return (
				!failed &&
				(!!queued || (!index.invalid && Date.now() < rebuildingUntil))
			);
		},
		get snapshot() {
			if (
				failed ||
				rebuildingUntil ||
				queued ||
				index.invalid ||
				!index.entries.size
			)
				return undefined;
			return {
				currentVersion: index.currentVersion,
				entries: [...index.entries.values()],
			};
		},
	};
}
// Only notifications already buffered at dispatch can be covered by a snapshot.
function replyBoundary(updates) {
	let covered;
	return {
		get covered() {
			return covered;
		},
		dispatch(reply) {
			if (reply?.currentVersion === 0 && reply.entries?.length === 0)
				updates.length = 0;
			covered = updates.length;
		},
	};
}
export async function startupSuggestions(request, updates, retries = 1) {
	const boundary = replyBoundary(updates);
	const initial = await request(
		"search/getSuggestionsDatabase",
		{},
		boundary.dispatch,
	);
	const index = initialSuggestions(initial, updates, boundary.covered);
	if (index.invalid) {
		if (!retries) throw Error("Incomplete initial suggestion stream.");
		return startupSuggestions(request, updates, 0);
	}
	return { index, processed: updates.length, retries };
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
	async function request(method, params = {}, onReply) {
		if (closed) throw Error("Enso session closed.");
		return sendRpc(
			ws,
			pending,
			method,
			params,
			starting ? startup : undefined,
			execution,
			onReply,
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
		const live = await waitForSuggestions(
			request,
			updates,
			startup,
			(entries) =>
				nodes.every((n) => types.has(n.id)) && suggestionsReady(entries),
			delay,
			(index) => {
				stop();
				const live = liveSuggestions(index, (reply) =>
					request("search/getSuggestionsDatabase", {}, reply),
				);
				on("search/suggestionsDatabaseUpdates", live.receive);
				on("closed", live.stop);
				starting = false;
				updates.length = 0;
				return live;
			},
		);
		return {
			pid: child.pid,
			get closed() {
				return closed;
			},
			request,
			close,
			on,
			get refreshing() {
				return live.refreshing;
			},
			refreshSuggestions: live.refresh,
			get snapshot() {
				return live.snapshot;
			},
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

export async function waitForSuggestions(
	request,
	updates,
	startup,
	ready,
	pause = delay,
	handoff = (index) => index,
) {
	let { index, processed, retries } = await startupSuggestions(
		request,
		updates,
	);
	let heldSince, heldVersion;

	while (true) {
		startup.throwIfAborted();
		while (processed < updates.length) index.merge(updates[processed++], true);
		if (index.pendingVersion !== heldVersion) {
			heldVersion = index.pendingVersion;
			heldSince = heldVersion === undefined ? undefined : Date.now();
		}
		if (
			index.invalid ||
			(retries && heldSince !== undefined && Date.now() - heldSince >= 1000)
		) {
			if (!retries) throw Error("Incomplete initial suggestion stream.");
			({ index, processed, retries } = await startupSuggestions(
				request,
				updates,
				0,
			));
			heldVersion = undefined;
			heldSince = undefined;
			continue;
		}
		if (index.pendingVersion === undefined && ready(index.entries)) break;
		await pause(100, undefined, { signal: startup });
	}
	return handoff(index);
}
