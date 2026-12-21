import type {
	GraphDiscovery,
	GraphEditor,
	GraphSnapshot,
	WorkflowClient,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { ensoInteger } from "./enso-integer";
export interface Project extends WorkflowClient, GraphEditor {
	snapshot(): WorkflowSnapshot;
	readonly canUndo: boolean;
	readonly canRedo: boolean;
	history(action: "undo" | "redo"): Promise<void>;
	discovery: GraphDiscovery;
	readGraph(): GraphSnapshot;
	close(): void;
}
export interface Provider {
	label: string;
	connect(onLost?: () => void): Project;
}

// Project identity survives File switches, while each connection has its own owner.
let closing: Promise<void> = Promise.resolve();
let retryClose: (() => Promise<void>) | undefined;
let projectKey: string | undefined;
function localProject(onLost?: () => void): Project {
	let stale = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	projectKey ??= crypto.randomUUID();
	const key = projectKey;
	const token = crypto.randomUUID();
	async function request(
		method:
			| "status"
			| "open"
			| "close"
			| "discover"
			| "commit"
			| "undo"
			| "redo",
		body: unknown = {},
	) {
		const response = await fetch("/api/studio/" + method, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Studio-Session": token,
				"X-Studio-Project": key,
			},
			body: JSON.stringify(body),
			keepalive: method === "close",
			signal: method === "status" ? AbortSignal.timeout(5000) : undefined,
		});
		// A different owner means this token no longer holds the project.
		if (method === "close" && response.status === 409) return;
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
	) {
		if (method === "close" || method === "open") return request(method, body);
		if (closed || stale) throw Error("Project disconnected.");
		try {
			const data = await request(method, body);
			if (stale || closed) throw Error("Project disconnected.");
			return data;
		} catch {
			if (!closed && !stale) {
				stale = true;
				clearTimeout(timer);
				onLost?.();
			}
			throw Error("Connection lost. Reopen the project.");
		}
	}
	function monitor() {
		if (!closed && !stale && onLost)
			timer = setTimeout(() => {
				void send("status").then(monitor, () => {});
			}, 5000);
	}
	let closed = false,
		opening = false;
	function close() {
		if (closed) return;
		closed = true;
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
	let graph: GraphSnapshot;
	let snapshot: WorkflowSnapshot;
	let canUndo = false,
		canRedo = false;
	function update(data: {
		graph: GraphSnapshot;
		snapshot: WorkflowSnapshot;
		canUndo: boolean;
		canRedo: boolean;
	}) {
		({ graph, snapshot, canUndo, canRedo } = data);
	}
	return {
		async readWorkflow() {
			await closing;
			if (!closed && retryClose) await retryClose();
			if (closed) throw Error("Project closed.");
			opening = true;
			const data = await send("open");
			update(data);
			monitor();
			return snapshot;
		},
		readGraph: () => graph,
		get canUndo() {
			return canUndo;
		},
		get canRedo() {
			return canRedo;
		},
		async history(action) {
			const data = await send(action, {
				graphId: graph.graphId,
				baseRevision: graph.revision,
			});
			if (data.status === "rejected") throw Error(data.message);
			if (data.status !== "committed")
				throw Error("Workflow changed. Try again.");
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
				edit.commands.length !== 1 ||
				command?.kind !== "create" ||
				!command.producer
			)
				return { status: "rejected", message: "Choose a method and receiver." };
			if (!command.name.trim())
				return { status: "rejected", message: "Enter a step name." };
			if (command.values.some((v) => v !== "" && ensoInteger(v) === undefined))
				return {
					status: "rejected",
					message: "This project supports whole numbers or the Enso default.",
				};
			return {
				status: "ready",
				description: "Add " + command.name,
				affected: [],
			};
		},
		async commitGraphEdit(edit) {
			const data = await send("commit", edit);
			if (data.status === "committed") {
				update(data);
			}
			return data;
		},
		discovery: { discover: (query) => send("discover", query) },
		close,
	};
}
export const providers: Record<string, Provider> = import.meta.env.STUDIO_LOCAL
	? { enso: { label: "Enso tables", connect: localProject } }
	: {};
