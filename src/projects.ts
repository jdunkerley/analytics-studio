import type { WorkflowClient } from "@analytics-studio/sdk";
export interface Project extends WorkflowClient {
	close(): void;
}
export interface Provider {
	label: string;
	connect(): Project;
}

function localProject(): Project {
	const token = crypto.randomUUID();
	async function send(method: "open" | "close") {
		const response = await fetch("/api/studio/" + method, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Studio-Session": token,
			},
			body: "{}",
			keepalive: method === "close",
		});
		if (!response.ok)
			throw Error(
				response.status === 409
					? "The local project is busy or closing. Retry after it closes."
					: response.status === 403
						? "Open Studio on http://127.0.0.1 using the port printed by Vite."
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
	return { readWorkflow: () => send("open"), close };
}
export const providers: Record<string, Provider> = import.meta.env.STUDIO_LOCAL
	? { enso: { label: "Enso tables", connect: localProject } }
	: {};
