import type {
	ComponentSearch,
	DiscoveryRequest,
	DiscoveryResult,
	EditResult,
	EvaluationState,
	GraphDiscovery,
	GraphEdit,
	GraphEditor,
	GraphSnapshot,
	ObservableEditor,
	SourceDraftEditor,
	WorkflowClient,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { SourceConflict } from "@analytics-studio/sdk";
import { ensoInteger, validateAppend } from "./enso-append";
import { conditions } from "./enso-conditions";
import { ensoRequestLimit } from "./enso-transport";
import { planWire } from "./enso-wires";
import { inputLimit } from "./import-table";
export interface Project
	extends WorkflowClient,
		GraphEditor,
		Pick<ObservableEditor, "read" | "subscribe">,
		SourceDraftEditor {
	snapshot(): WorkflowSnapshot;
	readonly historyPosition?: number;
	readonly canUndo: boolean;
	readonly canRedo: boolean;
	history(action: "undo" | "redo"): Promise<void>;
	/** Both writes call sending once consent and size checks have passed, before a
	 * selected file is read. */
	commitGraphEdit(edit: GraphEdit, sending?: () => void): Promise<EditResult>;
	applySource(
		source: string,
		baseRevision: number,
		sending?: () => void,
	): ReturnType<SourceDraftEditor["applySource"]>;
	discovery: GraphDiscovery;
	readGraph(): GraphSnapshot;
	close(): void;
}
export interface Provider {
	label: string;
	connect(onLost?: () => void): Project;
	/** Newest workflow known to be saved. Reading it never runs code. */
	lastConfirmed?(): WorkflowSnapshot | undefined;
}

/** Tell the user how to reconnect the project they had open. */
export function lostConnection(label: string) {
	return `Connection lost. Switch projects and reopen ${label} from File.`;
}
/** A request was sent and its outcome never arrived. The server may have acted on it. */
export class LostReply extends Error {}
// Project identity survives File switches, while each connection has its own owner.
let closing: Promise<void> = Promise.resolve();
let retryClose: (() => Promise<void>) | undefined;
const tables = {
	label: "Enso tables",
	key: undefined as string | undefined,
	// A write can checkpoint code even if its response never reaches the page.
	mayHaveSavedCode: false,
	// Keep edited code readable if the project cannot run again.
	lastConfirmed: undefined as WorkflowSnapshot | undefined,
};
const blank = { ...tables, label: "Blank Enso project" };
const oversized = {
	status: "rejected",
	message:
		"Edit too large. Shorten the edit and try again (64 KiB request limit).",
};
function localProject(onLost?: () => void, project = tables): Project {
	let stale = false;
	const activeRequests = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	project.key ??= crypto.randomUUID();
	const key = project.key;
	const token = crypto.randomUUID();
	async function request(
		method:
			| "status"
			| "open"
			| "close"
			| "source"
			| "discover"
			| "commit"
			| "undo"
			| "redo",
		body: unknown = {},
		signal?: AbortSignal,
	) {
		const fileBody =
			method === "commit" && body instanceof Blob ? body : undefined;
		const json = fileBody ? "" : JSON.stringify(body);
		if (
			method === "discover" &&
			new TextEncoder().encode(json).length > ensoRequestLimit
		)
			return {
				kind: "unavailable",
				message: "That search is too large. Shorten it and try again.",
			};
		if (method === "commit" && graph.capabilities.editSource)
			project.mayHaveSavedCode = true;
		const response = await fetch("/api/studio/" + method, {
			method: "POST",
			headers: {
				"Content-Type": fileBody
					? "application/octet-stream"
					: "application/json",
				"X-Studio-Session": token,
				"X-Studio-Project": key,
			},
			body: fileBody ?? json,
			keepalive: method === "close",
			signal:
				method === "status" || method === "source"
					? AbortSignal.timeout(5000)
					: method === "close" || method === "open"
						? undefined
						: (signal ?? activeRequests.signal),
		});
		// A different owner means this token no longer holds the project.
		if (method === "close" && response.status === 409) return;
		if (method === "commit" && response.status === 413) return oversized;
		// A server from before control refreshes accepts only an empty status check.
		if (method === "status" && response.status === 400 && json !== "{}")
			return request(method);
		// Live choices are optional, so a server without them keeps its project.
		if (
			response.status === 400 &&
			method === "discover" &&
			(body as { controls?: unknown }).controls
		)
			return {
				kind: "unavailable",
				retryable: false,
				message: "This server cannot list choices. Type values instead.",
			};
		if (!response.ok)
			throw Error(
				response.status === 409
					? "The local project is busy or closing. Retry after it closes."
					: response.status === 403
						? "Open Studio on http://127.0.0.1 using the port printed by Vite."
						: method === "discover"
							? "Could not load components. Check the engine and try again."
							: method === "open"
								? "Could not open the local project. Check the engine and try again."
								: "Connection lost. Reopen the local project.",
			);
		return response.json();
	}
	async function send(
		method: Parameters<typeof request>[0],
		body: unknown = {},
		signal?: AbortSignal,
	) {
		if (method === "close" || method === "open") return request(method, body);
		if (closed || stale) throw Error("Project disconnected.");
		try {
			const data = await request(method, body, signal);
			if (stale || closed) throw Error("Project disconnected.");
			return data;
		} catch (error) {
			if (method === "discover" && signal?.aborted) throw error;
			// Fetch may fail before headers or while reading the response body.
			if (
				method === "discover" &&
				error instanceof TypeError &&
				!closed &&
				!stale
			)
				throw Error("Could not load components. Try again.");
			if (!closed && !stale) {
				stale = true;
				activeRequests.abort();
				clearTimeout(timer);
				onLost?.();
			}
			throw new LostReply(lostConnection(project.label));
		}
	}
	let controlVersion = "";
	const controlListeners = new Set<() => void>();
	function adoptControls(version: unknown) {
		if (typeof version !== "string" || version === controlVersion) return;
		controlVersion = version;
		for (const notify of controlListeners) notify();
	}
	function monitor() {
		if (!closed && !stale && onLost)
			timer = setTimeout(() => {
				void send("status", { revision: graph.revision }).then(
					(data) => {
						adoptControls(data.controlVersion);
						const next = data.graph;
						if (
							next &&
							next.graphId === graph.graphId &&
							next.revision === graph.revision
						) {
							graph = next;
							state = { ...state };
							for (const notify of listeners) notify();
						}
						monitor();
					},
					() => {},
				);
			}, 5000);
	}
	// Leave browser connections available for status and edits while Enso serializes reads.
	const waiting = new Set<() => void>();
	let activeControls = 0;
	function dispatchControls() {
		for (const start of waiting) {
			if (activeControls >= 2) break;
			waiting.delete(start);
			start();
		}
	}
	let closed = false,
		opening = false;
	function close() {
		if (closed) return;
		closed = true;
		activeRequests.abort();
		clearTimeout(timer);
		window.removeEventListener("pagehide", close);
		if (opening) {
			const release = async () => {
				await send("close");
				retryClose = undefined;
			};
			closing = release().catch(() => {
				retryClose = release;
			});
		}
	}
	window.addEventListener("pagehide", close);
	let sequence = 0;
	const menus = new Map<string, { request: number; result: DiscoveryResult }>();
	function outputKey({ nodeId, portId }: { nodeId: string; portId: string }) {
		return JSON.stringify([nodeId, portId]);
	}
	let graph: GraphSnapshot;
	let snapshot: WorkflowSnapshot;
	let historyPosition = 0;
	let canUndo = false,
		canRedo = false;
	const listeners = new Set<() => void>();
	let state: EvaluationState;
	function update(data: {
		graph: GraphSnapshot;
		snapshot: WorkflowSnapshot;
		historyPosition?: number;
		canUndo: boolean;
		canRedo: boolean;
		controlVersion?: string;
	}) {
		menus.clear();
		({ graph, snapshot, canUndo, canRedo, historyPosition = 0 } = data);
		if (graph.capabilities.editSource) project.lastConfirmed = snapshot;
		state = {
			snapshot,
			source: snapshot.source,
			logs: snapshot.logs,
			revision: graph.revision,
			status: "applied",
		};
		for (const notify of listeners) notify();
		adoptControls(data.controlVersion);
	}
	// The server can save an edit whose reply never arrived. Read its Code
	// without running it so a failed reopen shows the newest saved version.
	async function recoverSource() {
		if (closed || !project.mayHaveSavedCode) return;
		try {
			const { source } = await request("source");
			if (
				!closed &&
				typeof source === "string" &&
				source !== project.lastConfirmed?.source
			)
				project.lastConfirmed = { source, steps: [], logs: [] };
		} catch {
			// Keep the last Code confirmed in this page.
		}
	}
	let trusted = false;
	function authorize() {
		if (!trusted)
			trusted = window.confirm(
				"Run your Enso code on this machine? Code edits run automatically after a pause. Code can access files and the network with your account's permissions. If an edit fails, Studio may run the previous code again. Undo cannot reverse external effects. Only run code you trust.",
			);
		return trusted;
	}
	const controls: NonNullable<GraphDiscovery["controls"]> = async (
		query,
		signal,
	) => {
		if (
			signal?.aborted ||
			query.graphId !== graph.graphId ||
			query.revision !== graph.revision
		)
			return { kind: "conflict" };
		if (!graph.capabilities.editSource || !authorize())
			return {
				kind: "unavailable",
				message: "Live controls require permission to run the project.",
			};

		const controller = new AbortController();
		const cancel = () => controller.abort();
		let timer: ReturnType<typeof setTimeout> | undefined;
		activeRequests.signal.addEventListener("abort", cancel);
		signal?.addEventListener("abort", cancel);
		let acquired = false;
		try {
			await new Promise<void>((done) => {
				function start() {
					activeControls++;
					acquired = true;
					// Waiting behind other cards does not count towards the deadline.
					timer = setTimeout(cancel, 10000);
					done();
				}
				controller.signal.addEventListener(
					"abort",
					() => {
						waiting.delete(start);
						done();
					},
					{ once: true },
				);
				waiting.add(start);
				dispatchControls();
			});
			if (
				signal?.aborted ||
				closed ||
				stale ||
				query.graphId !== graph.graphId ||
				query.revision !== graph.revision
			)
				return { kind: "conflict" };
			try {
				return await send("discover", query, controller.signal);
			} catch (error) {
				if (!controller.signal.aborted || signal?.aborted || closed || stale)
					throw error;
				return {
					kind: "unavailable",
					message: "Choices timed out. Try again.",
				};
			}
		} finally {
			clearTimeout(timer);
			activeRequests.signal.removeEventListener("abort", cancel);
			signal?.removeEventListener("abort", cancel);
			if (acquired) activeControls--;
			dispatchControls();
		}
	};
	async function commit(edit: unknown, sending?: () => void) {
		// Check the size first so an edit that cannot run never asks for permission.
		if (
			new TextEncoder().encode(JSON.stringify(edit)).length > ensoRequestLimit
		)
			return oversized;
		if (graph.capabilities.editSource && !authorize())
			return { status: "rejected", message: "Execution cancelled." };
		sending?.();
		const data = await send("commit", edit);
		if (data.status === "committed") update(data);
		return data;
	}
	async function searchComponents(
		query: DiscoveryRequest,
		search: ComponentSearch,
	): Promise<DiscoveryResult> {
		if (!search.keys?.length) return send("discover", query);
		// For favourites the public cursor counts saved keys. The server resolves
		// a single bounded batch in the same graph and suggestion generation.
		const keys = [...new Set(search.keys)];
		const limit = Math.min(40, search.limit ?? 40);
		let cursor = search.offset ?? 0;
		if (
			!Number.isSafeInteger(cursor) ||
			cursor < 0 ||
			(cursor > 0 && search.version === undefined) ||
			!Number.isSafeInteger(limit) ||
			limit < 1
		)
			return { kind: "unavailable", message: "Invalid favourites page." };
		const encoder = new TextEncoder();
		const batch: string[] = [];
		const request = {
			...query,
			search: { ...search, keys: batch, offset: 0 },
		};
		let size = encoder.encode(JSON.stringify(request)).length;
		while (cursor < keys.length && batch.length < limit) {
			const key = keys[cursor];
			if (typeof key !== "string") {
				cursor++;
				continue;
			}
			const bytes =
				encoder.encode(JSON.stringify(key)).length + (batch.length ? 1 : 0);
			if (size + bytes > ensoRequestLimit) {
				if (batch.length) break;
				// An individually oversized identity cannot be transmitted. Other keys remain usable.
				cursor++;
				continue;
			}
			size += bytes;
			batch.push(key);
			cursor++;
		}
		const response: DiscoveryResult = await send("discover", request);
		if (response.kind !== "components") return response;
		return { ...response, next: cursor < keys.length ? cursor : undefined };
	}
	return {
		read: () => state,
		subscribe(notify) {
			listeners.add(notify);
			return () => {
				listeners.delete(notify);
			};
		},
		consent: {
			get authorized() {
				return trusted;
			},
			authorize,
		},
		async applySource(source, baseRevision, sending) {
			if (!graph.capabilities.editSource || baseRevision !== graph.revision)
				throw new SourceConflict("Workflow changed. Reopen the project.");
			const data = await commit(
				{
					graphId: graph.graphId,
					baseRevision,
					commands: [{ kind: "setSource", source }],
				},
				sending,
			);
			if (data.status === "conflict")
				throw new SourceConflict("Workflow changed. Reopen the project.");
			if (data.status !== "committed" && data.status !== "unchanged")
				throw Error(data.message ?? "Workflow changed. Reopen Code.");
			return { snapshot, revision: graph.revision };
		},
		async readWorkflow() {
			await closing;
			let data: Parameters<typeof update>[0];
			try {
				if (!closed && retryClose) await retryClose();
				if (closed) throw Error("Project closed.");
				if (project.mayHaveSavedCode && !authorize())
					throw Error("Execution cancelled.");
				opening = true;
				data = await send("open", project === blank ? { blank: true } : {});
			} catch (error) {
				await recoverSource();
				throw error;
			}
			// A newer connection may already hold later Code.
			if (closed) throw Error("Project closed.");
			update(data);
			monitor();
			return snapshot;
		},
		readGraph: () => graph,
		get historyPosition() {
			return historyPosition;
		},
		get canUndo() {
			return canUndo;
		},
		get canRedo() {
			return canRedo;
		},
		async history(action) {
			const { graphId, revision: baseRevision } = graph;
			const data = await send(action, { graphId, baseRevision });
			if (data.status === "rejected") throw Error(data.message);
			// The server also answers this while another write runs. Then it is still at the
			// revision that this was sent for. The page may have moved on while it waited.
			if (data.status === "conflict" && data.revision === baseRevision)
				throw Error("An edit is in progress.");
			if (data.status !== "committed")
				throw new SourceConflict("Workflow changed. Try again.");
			update(data);
		},
		snapshot: () => snapshot,
		previewGraphEdit(edit) {
			if (
				edit.graphId !== graph.graphId ||
				edit.baseRevision !== graph.revision
			)
				return { status: "conflict", revision: graph.revision };
			const command = edit.commands[0];
			if (
				edit.commands.length === 1 &&
				(command?.kind === "setInput" || command?.kind === "swapInputs")
			)
				return planWire(graph, command);
			if (
				command &&
				edit.commands.length === 1 &&
				((command.kind === "rename" && graph.capabilities.rename) ||
					(command.kind === "setExpression" &&
						graph.capabilities.setExpression))
			)
				return {
					status: "ready",
					description: "Edit step",
					affected: [command.nodeId],
				};
			if (
				edit.commands.length !== 1 ||
				(command?.kind !== "create" &&
					!(
						command?.kind === "configure" &&
						(graph.capabilities.editSource ||
							graph.nodes.some(
								(n) =>
									n.id === command.nodeId &&
									n.parameters?.key === command.operationId,
							))
					)) ||
				(!command.producer && !graph.capabilities.createSource)
			)
				return { status: "rejected", message: "Choose a method and receiver." };
			if (
				!graph.capabilities.editSource &&
				command.producer &&
				command.values.some((v) => v !== "" && ensoInteger(v) === undefined)
			)
				return { status: "rejected", message: "Enter a whole number." };
			if (command.kind === "configure")
				return {
					status: "ready",
					description: "Update arguments",
					affected: [command.nodeId],
				};
			if (!command.name.trim())
				return { status: "rejected", message: "Enter a step name." };
			const menu = menus.get(
				command.producer ? outputKey(command.producer) : "source",
			)?.result;
			const method =
				menu?.kind === "components"
					? menu.components.find((d) => d.key === command.operationId)
					: undefined;
			if (!method || method.unavailable)
				return {
					status: "rejected",
					message: method?.unavailable ?? "Choose an available method.",
				};
			if (!graph.capabilities.editSource)
				try {
					validateAppend(
						graph.nodes,
						command.name,
						method.arguments,
						command.values,
						!command.producer,
					);
				} catch (error) {
					return {
						status: "rejected",
						message:
							error instanceof Error ? error.message : "Invalid arguments.",
					};
				}
			return {
				status: "ready",
				description: "Add " + command.name,
				affected: [],
			};
		},
		async commitGraphEdit(edit, sending) {
			if (!edit.attachment) return commit(edit, sending);
			if (
				edit.graphId !== graph.graphId ||
				edit.baseRevision !== graph.revision
			)
				return { status: "conflict", revision: graph.revision };
			if (!graph.capabilities.editSource)
				return { status: "rejected", message: "File selection unavailable." };
			const {
				attachment: { index, file },
				...command
			} = edit;
			const header = JSON.stringify({ edit: command, index, name: file.name });
			if (new TextEncoder().encode(header).length > ensoRequestLimit)
				return oversized;
			if (file.size > inputLimit)
				return {
					status: "rejected",
					message: "Choose a CSV file up to 5 MiB.",
				};
			if (!authorize())
				return { status: "rejected", message: "Execution cancelled." };
			sending?.();
			let bytes: ArrayBuffer;
			try {
				bytes = await file.arrayBuffer();
			} catch {
				return {
					status: "rejected",
					message: "Could not read that file. Choose it again.",
				};
			}
			if (
				edit.graphId !== graph.graphId ||
				edit.baseRevision !== graph.revision
			)
				return { status: "conflict", revision: graph.revision };
			return commit(new Blob([header + "\n", bytes]));
		},
		discovery: {
			controlUpdates: {
				read: () => controlVersion,
				subscribe(listener) {
					controlListeners.add(listener);
					return () => {
						controlListeners.delete(listener);
					};
				},
			},
			argumentForm: conditions,
			get automaticControls() {
				return trusted;
			},
			get controls() {
				return graph?.capabilities.editSource ? controls : undefined;
			},
			async discover(query) {
				if ("controls" in query)
					return {
						kind: "unavailable",
						message: "Use the authorized controls request.",
					};
				// Search pages are browse-only. Keep them out of the menus used to edit.
				if (query.search) return searchComponents(query, query.search);
				const key =
					"configureNodeId" in query.context &&
					query.context.configureNodeId !== undefined
						? JSON.stringify(["configure", query.context])
						: query.context.kind === "source"
							? "source"
							: query.context.kind === "append"
								? outputKey(query.context.producer)
								: undefined;
				const request = ++sequence;
				const result: DiscoveryResult = await send("discover", query);
				if (
					key &&
					query.graphId === graph?.graphId &&
					query.revision === graph.revision
				) {
					const latest = menus.get(key);
					if (latest && latest.request > request) return latest.result;
					if (!(result.kind === "unavailable" && result.retryable))
						menus.set(key, { request, result });
				}
				return result;
			},
		},
		close,
	};
}
export const providers: Record<string, Provider> = import.meta.env.STUDIO_LOCAL
	? {
			enso: {
				label: tables.label,
				connect: (lost?: () => void) => localProject(lost, tables),
				lastConfirmed: () => tables.lastConfirmed,
			},
			...(import.meta.env.STUDIO_BLANK
				? {
						blank: {
							label: blank.label,
							connect: (lost?: () => void) => localProject(lost, blank),
							lastConfirmed: () => blank.lastConfirmed,
						},
					}
				: {}),
		}
	: {};
