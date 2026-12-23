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

it("previews only methods discovered for the current output and validates names and parameters", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const producer = { nodeId: "t", portId: "out" };
	const graph = {
		graphId: "g",
		revision: 3,
		nodes: [{ id: "t", name: "trips", outputs: [{ id: "out" }] }],
	};
	vi.stubGlobal("fetch", async (url: string) =>
		Response.json(
			url.endsWith("/discover")
				? {
						kind: "components",
						components: [
							{ key: "take", label: "take", arguments: [{ optional: false }] },
						],
					}
				: { graph },
		),
	);
	const { providers } = await import("./projects");
	const p = providers.enso?.connect();
	if (!p) throw Error("Missing project");
	try {
		await p.readWorkflow();
		await p.discovery.discover({
			graphId: "g",
			revision: 3,
			context: { kind: "append", producer },
		});
		const command = {
			kind: "create" as const,
			producer,
			name: "first",
			operationId: "take",
			values: ["2"],
		};
		const preview = (changes: Partial<typeof command>) =>
			p.previewGraphEdit({
				graphId: "g",
				baseRevision: 3,
				commands: [{ ...command, ...changes }],
			}).status;
		expect(preview({})).toBe("ready");
		for (const change of [
			{ name: "trips" },
			{ name: "case" },
			{ name: "bad name" },
			{ operationId: "unknown" },
			{ producer: { ...producer, portId: "missing" } },
			{ values: [] },
		])
			expect(preview(change)).toBe("rejected");
	} finally {
		p.close();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it.each(["undo", "redo", "commit"] as const)(
	"ends a disconnected %s session and prevents retries",
	async (action) => {
		vi.stubEnv("STUDIO_LOCAL", "1");
		const lost = vi.fn();
		const fetcher = vi.fn(async (url: string) =>
			url.endsWith("/open")
				? Response.json({ graph: { graphId: "g", revision: 0 } })
				: new Response(null, { status: 409 }),
		);
		vi.stubGlobal("fetch", fetcher);
		const { providers } = await import("./projects");
		const p = providers.enso?.connect(lost);
		if (!p) throw Error("Missing project");
		try {
			await p.readWorkflow();
			await expect(
				action === "commit"
					? p.commitGraphEdit({ graphId: "g", baseRevision: 0, commands: [] })
					: p.history(action),
			).rejects.toThrow(/reopen.*File/i);
			await expect(p.history("undo")).rejects.toThrow(/disconnected/i);
			expect(lost).toHaveBeenCalledTimes(1);
			expect(fetcher).toHaveBeenCalledTimes(2);
		} finally {
			p.close();
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
	},
);
