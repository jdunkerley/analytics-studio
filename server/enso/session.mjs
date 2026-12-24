import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:net";
import timers from "node:timers/promises";
import { supported } from "./commands.mjs";
import { methods } from "./discovery.mjs";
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
export function waitForMain(events, id, signal, resultId) {
	return new Promise((resolve, reject) => {
		let complete = false;
		let hasResult = !resultId;
		const ready = () => {
			if (complete && hasResult) {
				clear();
				resolve(true);
			}
		};
		const finish = ({ contextId }) => {
			if (contextId !== id) return;
			complete = true;
			ready();
		};
		const fail = ({ contextId }) => {
			if (contextId === id) {
				clear();
				reject(Error("Enso main execution failed."));
			}
		};
		const observe = ({ contextId, updates }) => {
			if (contextId !== id) return;
			for (const update of updates) {
				if (update.expressionId !== resultId) continue;
				const kind = update.payload?.type;
				if (kind === "Panic" || kind === "DataflowError")
					return fail({ contextId });
				if (kind === "Value" && update.type?.length) hasResult = true;
			}
			ready();
		};
		const abort = () => {
			clear();
			reject(signal.reason);
		};
		function clear() {
			events.off("executionContext/executionComplete", finish);
			events.off("executionContext/expressionUpdates", observe);
			events.off("executionContext/executionFailed", fail);
			signal.removeEventListener("abort", abort);
		}
		signal.throwIfAborted();
		events.on("executionContext/executionComplete", finish);
		if (resultId) events.on("executionContext/expressionUpdates", observe);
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
/** Groups only organise the picker. Wait briefly, then accept a late reply. */
export function componentGroups(request, limit = 1000) {
	let current = [];
	let version = 0;
	const loaded = request("runtime/getComponentGroups").then(
		(result) => {
			if (!Array.isArray(result?.componentGroups)) return;
			current = result.componentGroups;
			version++;
		},
		(error) => console.warn("Enso component groups unavailable", error.name),
	);
	let timer;
	const waited = new Promise((resolve) => {
		timer = setTimeout(resolve, limit);
	});
	return {
		ready: Promise.race([loaded, waited]).finally(() => clearTimeout(timer)),
		get current() {
			return current;
		},
		get version() {
			return version;
		},
	};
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
		((s.type !== "method" && s.type !== "constructor") ||
			Array.isArray(s.arguments))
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
export function suggestionsReady(
	entries,
	needsTable,
	editable,
	allowMissingSource = false,
) {
	let project = false,
		number = !needsTable,
		// A missing constructor limits source creation, not confirmed results.
		source = !needsTable || !editable || allowMissingSource,
		table = !needsTable;
	for (const { suggestion: s } of entries.values()) {
		if (!source && s.name === "new") {
			source = methods(
				{ entries: [{ suggestion: s }] },
				{ modules: ["Standard.Table.Table"], sources: true },
			).some((d) => supported(d, true));
		}
		if (s.type === "method" && !s.fromCatalogue) {
			if (s.module === "local.Studio.Main" && s.name === "main") project = true;
			if (
				s.module === "Standard.Base.Data.Numbers" &&
				s.selfType === "Standard.Base.Data.Numbers.Number"
			)
				number = true;
			if (s.module === "Standard.Table.Table" && s.name === "take")
				table = true;
		}
		if (project && number && table && source) return true;
	}
	return false;
}
// Equal-version notifications can contain distinct changes. When versions
// jump, never offer a partial index to discovery or commit validation.
export function liveSuggestions(
	index,
	load,
	needsTable = () => true,
	editable = false,
) {
	let rebuildingUntil = 0;
	let importRetryAt = 0;
	let settleAt = 0;

	let required = needsTable();
	function checkImports() {
		if (failed || queued || required === needsTable()) return;
		required = needsTable();
		retried = false;
		settleAt = 0;
		rebuildingUntil = ready() ? 0 : Date.now() + 30000;
		// Unrelated library traffic must not postpone an import retry.
		importRetryAt = rebuildingUntil ? Date.now() + 1000 : 0;
		armRecovery();
	}

	function ready(quiet = false) {
		return (
			index.pendingVersion === undefined &&
			suggestionsReady(index.entries, needsTable(), editable, quiet)
		);
	}

	let timer;
	let retried = false;
	function settle() {
		rebuildingUntil = 0;
		importRetryAt = 0;
		settleAt = 0;
	}
	function reload() {
		if (failed) return;
		retried = true;
		void refresh(index.pendingVersion ?? index.currentVersion);
	}
	function armRecovery() {
		clearTimeout(timer);
		if (failed) return;
		if (retried || (!importRetryAt && index.pendingVersion === undefined)) {
			if (rebuildingUntil && !index.invalid && ready(true)) {
				// Let a late source batch arrive before exposing just receiver methods.
				// Later batches must not extend this wait.
				settleAt ||= Math.min(Date.now() + 5000, rebuildingUntil);
				timer = setTimeout(settle, Math.max(0, settleAt - Date.now()));
				timer.unref?.();
			} else if (rebuildingUntil && !retried) {
				// A quiet, incomplete index gets one reload when its window ends.
				timer = setTimeout(reload, Math.max(0, rebuildingUntil - Date.now()));
				timer.unref?.();
			}
			return;
		}
		timer = setTimeout(
			reload,
			importRetryAt ? Math.max(0, importRetryAt - Date.now()) : 1000,
		);
		timer.unref?.();
	}
	// Equal engine versions may still change the ordered result set.
	let suggestionVersion = 0;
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
		checkImports();
		// A busy process can deliver a batch before the overdue settle timer.
		if (settleAt && Date.now() >= settleAt && ready(true)) {
			clearTimeout(timer);
			settle();
		}
		if (rebuildingUntil) {
			// Discovery stays unavailable after the window ends, but a later batch
			// can still complete the index.
			const expired = Date.now() >= rebuildingUntil;
			const minimum = Math.max(index.pendingVersion ?? 0, batch.currentVersion);
			index.merge(batch, true);
			suggestionVersion++;
			if (index.invalid) {
				if (retried) {
					failed = true;
					return;
				}
				retried = true;
				return refresh(minimum);
			}
			if (ready(expired)) settle();
			armRecovery();
			return;
		}
		if (!index.hasGap(batch)) {
			if (batch.currentVersion >= index.currentVersion && batch.updates.length)
				suggestionVersion++;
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
		importRetryAt = 0;

		try {
			for (let attempt = 0; attempt < 2; attempt++) {
				queued = [];
				const boundary = replyBoundary(queued);
				const fresh = await load(boundary.dispatch);
				if (failed) return;
				// A different notification can share the missed change's version.
				// Only an authoritative reply or a version-zero reset covers it.
				const reset = fresh.entries.length === 0 && fresh.currentVersion === 0;
				const stale = !reset && fresh.currentVersion < minimum;
				const candidate = initialSuggestions(fresh, queued, boundary.covered);
				if (stale || candidate.invalid) {
					for (const update of queued)
						minimum = Math.max(minimum, update.currentVersion);
					continue;
				}
				index = candidate;
				suggestionVersion++;

				settleAt = 0;
				rebuildingUntil =
					(editable || !fresh.entries.length) && !ready()
						? Date.now() + 30000
						: 0;

				armRecovery();
				return;
			}
			failed = true;
		} catch {
			failed = true;
		} finally {
			queued = undefined;
			checkImports();
		}
	}
	function available() {
		checkImports();
		return !(
			failed ||
			rebuildingUntil ||
			queued ||
			index.invalid ||
			!index.entries.size
		);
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
			checkImports();
			return (
				!failed &&
				(!!queued || (!index.invalid && Date.now() < rebuildingUntil))
			);
		},
		get controlVersion() {
			const state = this.refreshing
				? "loading"
				: available()
					? "ready"
					: "failed";
			return state + ":" + suggestionVersion;
		},
		get suggestionVersion() {
			return suggestionVersion;
		},
		get snapshot() {
			if (!available()) return undefined;
			return {
				currentVersion: index.currentVersion,
				entries: [...index.entries.values()],
			};
		},
	};
}
export async function startMain(request, contextId, executionComplete) {
	const module = "local.Studio.Main";
	await request("executionContext/push", {
		contextId,
		// Push defaults to no execution. Start once, without replaying slow user code.
		execute: true,
		stackItem: {
			type: "ExplicitCall",
			methodPointer: { module, definedOnType: module, name: "main" },
			positionalArgumentsExpressions: [],
		},
	});
	await executionComplete;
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
export async function openSession({
	engine,
	project,
	signal,
	editable = false,
}) {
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
	const startupDeadline = Date.now() + 100000;
	const cancellation = AbortSignal.any([
		...(signal ? [signal] : []),
		controller.signal,
	]);
	const startup = AbortSignal.any([cancellation, AbortSignal.timeout(100000)]);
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
		const attach = (doc, room, options) =>
			new WebsocketProvider(`ws://${host}:${ydocPort}/project`, room, doc, {
				params,
				disableBc: true,
				awareness: provider?.awareness,
				...options,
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
		const { nodes, imports, resultId } = await projectGraph(contents, {
			graphId: rootId,
			revision: 0,
		});
		file.imports = imports;
		const { contextId } = await request("executionContext/create");
		const types = new Map();
		on("executionContext/expressionUpdates", (message) => {
			if (message.contextId === contextId)
				for (const u of message.updates)
					if (u.type?.length) types.set(u.expressionId, u.type);
		});
		const executionComplete = waitForMain(events, contextId, startup, resultId);
		execution = executionComplete;
		executionComplete.catch(() => {});
		await startMain(request, contextId, executionComplete);
		// Request the snapshot only after imports have executed. This engine
		// invalidates its index and delivers library entries as notifications.
		const live = await waitForSuggestions(
			request,
			updates,
			startup,
			(entries, allowMissingSource) =>
				suggestionsReady(
					entries,
					imports.includes("Standard.Table.Table"),
					editable,
					allowMissingSource,
				),
			timers.setTimeout,
			(index) => {
				stop();
				const live = liveSuggestions(
					index,
					(reply) => request("search/getSuggestionsDatabase", {}, reply),
					() => file.imports.includes("Standard.Table.Table"),
					editable,
				);
				on("search/suggestionsDatabaseUpdates", live.receive);
				on("closed", live.stop);
				starting = false;
				updates.length = 0;
				return live;
			},
			() => nodes.every((n) => types.has(n.id)),
			startupDeadline,
		);
		const groups = componentGroups(request);
		await groups.ready;
		cancellation.throwIfAborted();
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
			get suggestionVersion() {
				// Either change can reorder search results.
				return live.suggestionVersion + groups.version;
			},
			get controlVersion() {
				return live.controlVersion;
			},
			get snapshot() {
				const snapshot = live.snapshot;
				return snapshot && { ...snapshot, groups: groups.current };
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
	pause = timers.setTimeout,
	handoff = (index) => index,
	typesReady = () => true,
	startupDeadline = Infinity,
) {
	// Reserve time for the required workflow even if unrelated libraries keep arriving.
	const sourceDeadline = Math.min(Date.now() + 5000, startupDeadline - 1000);
	let index, processed, retries, heldSince, heldVersion;
	let waitingForTypes = false;
	let incompleteSince;
	try {
		({ index, processed, retries } = await startupSuggestions(
			request,
			updates,
		));
		while (true) {
			startup.throwIfAborted();
			if (processed < updates.length) incompleteSince = undefined;
			while (processed < updates.length)
				index.merge(updates[processed++], true);
			if (index.pendingVersion !== heldVersion) {
				heldVersion = index.pendingVersion;
				heldSince = heldVersion === undefined ? undefined : Date.now();
			}
			const quiet =
				incompleteSince !== undefined && Date.now() - incompleteSince >= 5000;
			waitingForTypes =
				!index.invalid &&
				heldVersion === undefined &&
				ready(index.entries, Date.now() >= sourceDeadline);
			if (waitingForTypes && typesReady()) break;
			// The first library stream may be slow. Reserve one database-only reload
			// for missing suggestions, never for outstanding execution types.
			if (heldVersion !== undefined) incompleteSince = undefined;
			else incompleteSince ??= Date.now();
			if (
				index.invalid ||
				(retries && quiet && !waitingForTypes) ||
				(retries && heldSince !== undefined && Date.now() - heldSince >= 1000)
			) {
				if (!retries) throw Error("Incomplete initial suggestion stream.");
				waitingForTypes = false;
				({ index, processed, retries } = await startupSuggestions(
					request,
					updates,
					0,
				));
				incompleteSince = undefined;
				heldVersion = undefined;
				heldSince = undefined;
				continue;
			}

			await pause(100, undefined, { signal: startup });
		}
	} catch (error) {
		if (startup.aborted && startup.reason?.name === "TimeoutError")
			throw Object.assign(
				Error("Suggestion readiness deadline exceeded.", { cause: error }),
				{
					code: waitingForTypes
						? "card type readiness timeout"
						: "suggestion readiness timeout",
				},
			);
		throw error;
	}
	return handoff(index);
}
