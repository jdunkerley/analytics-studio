import { expect, it, vi } from "vitest";

it("waits for a closing local project before opening another session", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const calls: string[] = [];
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	vi.stubGlobal("fetch", async (url: string) => {
		calls.push(url);
		if (url.endsWith("/close")) await gate;
		return Response.json({});
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Expected local provider");
		const first = local.connect();
		await first.readWorkflow();
		first.close();
		const next = local.connect();
		const pending = next.readWorkflow();
		await Promise.resolve();
		expect(calls).toEqual(["/api/studio/open", "/api/studio/close"]);
		release();
		await pending;
		expect(calls.at(-1)).toBe("/api/studio/open");
		next.close();
	} finally {
		release();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("retries an offline close with its original owner before reopening", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const calls: string[][] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		const token = new Headers(init.headers).get("X-Studio-Session") ?? "";
		calls.push([url, token]);
		if (calls.length === 2) throw new TypeError("offline");
		return Response.json({});
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Expected local provider");
		const first = local.connect();
		await first.readWorkflow();
		first.close();
		const next = local.connect();
		await next.readWorkflow();
		next.close();
		expect(calls.map(([url]) => url)).toEqual([
			"/api/studio/open",
			"/api/studio/close",
			"/api/studio/close",
			"/api/studio/open",
			"/api/studio/close",
		]);
		expect(calls[2]).toEqual(calls[1]);
		expect(calls[3]?.[1]).not.toBe(calls[0]?.[1]);
	} finally {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});
