import type {
	GraphDiscovery,
	GraphSnapshot,
	WorkflowClient,
} from "@analytics-studio/sdk";
export interface Project extends WorkflowClient {
	discovery: GraphDiscovery;
	readGraph(): GraphSnapshot;
	close(): void;
}
export interface Provider {
	label: string;
	connect(): Project;
}

function localProject(): Project {
	const token = crypto.randomUUID();
	async function send(
		method: "open" | "close" | "discover",
		body: unknown = {},
	) {
		const response = await fetch("/api/studio/" + method, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Studio-Session": token,
			},
			body: JSON.stringify(body),
			keepalive: method === "close",
		});
		if (
			method === "discover" &&
			(response.status === 409 || response.status === 503)
		)
			throw Error(
				"The local project session ended. Switch projects and reopen Enso tables from File.",
			);
		if (!response.ok)
			throw Error(
				response.status === 409
					? "The local project is busy or closing. Retry after it closes."
					: response.status === 403
						? "Open Studio on http://127.0.0.1 using the port printed by Vite."
						: method === "discover"
							? "Could not load components. Check the engine and try again."
							: "Could not open the local project. Check the engine and try again.",
			);
		return response.json();
	}
	let closed = false;
	function close() {
		if (closed) return;
		closed = true;
		window.removeEventListener("pagehide", close);
		void send("close").catch(() => {});
	}
	window.addEventListener("pagehide", close);
	let graph: GraphSnapshot;
	return {
		async readWorkflow() {
			const data = await send("open");
			graph = data.graph;
			return data.snapshot;
		},
		readGraph: () => graph,
		discovery: { discover: (query) => send("discover", query) },
		close,
	};
}
export const providers: Record<string, Provider> = import.meta.env.STUDIO_LOCAL
	? { enso: { label: "Enso tables", connect: localProject } }
	: {};
