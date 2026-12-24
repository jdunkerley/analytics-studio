import { beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
	vi.resetModules();
});

it("lets the user shorten an oversized Code request without reconnecting", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const lost = vi.fn();
	const sent: string[] = [];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		const body = String(options.body);
		if (url.endsWith("/commit")) sent.push(body);
		if (body.includes("backstop")) return Response.json({}, { status: 413 });
		const committed = url.endsWith("/commit");
		return Response.json({
			graph: {
				graphId: "demo",
				revision: committed ? 2 : 1,
				capabilities: { editSource: true },
			},
			status: "committed",
			snapshot: { source: committed ? "short" : "old", logs: [], steps: [] },
		});
	});
	try {
		const { providers } = await import("./projects");
		const project = providers.enso?.connect(lost);
		if (!project) throw Error("Missing local provider");
		try {
			await project.readWorkflow();
			await expect(
				project.applySource("x".repeat(1024 * 1024), 1),
			).rejects.toThrow(/too large/i);
			await expect(project.applySource("é".repeat(33000), 1)).rejects.toThrow(
				/too large/i,
			);
			expect(
				await project.commitGraphEdit({
					graphId: "demo",
					baseRevision: 1,
					commands: [
						{
							kind: "setExpression",
							nodeId: "a",
							expression: "x".repeat(65536),
						},
					],
				}),
			).toMatchObject({
				status: "rejected",
				message: expect.stringMatching(/too large/i),
			});
			// An edit that cannot run must not ask for or gain permission.
			expect(confirm).not.toHaveBeenCalled();
			expect(sent).toHaveLength(0);
			await expect(project.applySource("backstop", 1)).rejects.toThrow(
				/too large/i,
			);
			expect(lost).not.toHaveBeenCalled();
			expect(project.read().revision).toBe(1);
			expect((await project.applySource("short", 1)).revision).toBe(2);
		} finally {
			project.close();
		}
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("asks before opening a saved executable module and only reads its Code if cancelled", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const calls: string[] = [];
	vi.stubGlobal("fetch", async (url: string) => {
		calls.push(url);
		return Response.json({
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			snapshot: { source: "saved", steps: [], logs: [] },
			status: "committed",
		});
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Missing local provider");
		const first = local.connect();
		await first.readWorkflow();
		expect(confirm).not.toHaveBeenCalled();
		await first.applySource("saved", 1);
		first.close();
		confirm.mockReturnValueOnce(false);
		const cancelled = local.connect();
		try {
			await expect(cancelled.readWorkflow()).rejects.toThrow(/cancel/i);
		} finally {
			cancelled.close();
		}
		expect(calls).toEqual([
			"/api/studio/open",
			"/api/studio/commit",
			"/api/studio/close",
			"/api/studio/source",
		]);
		const next = local.connect();
		await next.readWorkflow();
		await next.applySource("another", 1);
		next.close();
		expect(confirm).toHaveBeenCalledTimes(3);
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("keeps free-form edits local until permission is granted and shares it across commits", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const graph = {
		graphId: "demo",
		revision: 1,
		capabilities: {
			editSource: true,
			rename: true,
			setExpression: true,
			createSource: true,
		},
	};
	const confirm = vi
		.spyOn(window, "confirm")
		.mockReturnValueOnce(false)
		.mockReturnValue(true);
	const commits: string[] = [];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (url.endsWith("/commit")) commits.push(String(options.body));
		return Response.json({
			graph,
			status: "committed",
			snapshot: { source: "old" },
		});
	});
	try {
		const { providers } = await import("./projects");
		if (!providers.enso) throw Error("Missing local provider");
		const project = providers.enso.connect();
		await project.readWorkflow();
		const updated = vi.fn();
		project.subscribe(updated);
		const edit = {
			graphId: "demo",
			baseRevision: 1,
			commands: [{ kind: "rename", nodeId: "a", name: "rides" }],
		} as const;
		expect(project.previewGraphEdit(edit).status).toBe("ready");
		await expect(project.applySource("main = 1", 1)).rejects.toThrow(/cancel/i);
		expect(commits).toHaveLength(0);
		await project.applySource("main = 1", 1);
		await project.commitGraphEdit(edit);
		expect(commits).toHaveLength(2);
		expect(updated).toHaveBeenCalledTimes(2);
		expect(project.read().snapshot).toBe(project.snapshot());
		expect(confirm).toHaveBeenCalledTimes(2);
		project.close();
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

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
		return Response.json({
			graph: { revision: 0, capabilities: {} },
			snapshot: { source: "", logs: [], steps: [] },
		});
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
		return Response.json({
			graph: { revision: 0, capabilities: {} },
			snapshot: { source: "", logs: [], steps: [] },
		});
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
				: {
						graph: { ...graph, capabilities: {} },
						snapshot: { source: "", steps: [], logs: [] },
					},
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
it("previews restricted take configuration with the same integer limit as creation", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubGlobal("fetch", async () =>
		Response.json({
			graph: {
				graphId: "g",
				revision: 1,
				capabilities: {},
				nodes: [{ id: "t", parameters: { key: "take" } }],
			},
			snapshot: { steps: [], logs: [], source: "" },
		}),
	);
	try {
		const { providers } = await import("./projects");
		const p = providers.enso?.connect();
		if (!p) throw Error("Missing provider");
		try {
			await p.readWorkflow();
			const preview = (value: string) =>
				p.previewGraphEdit({
					graphId: "g",
					baseRevision: 1,
					commands: [
						{
							kind: "configure",
							operationId: "take",
							nodeId: "t",
							producer: { nodeId: "trips", portId: "result" },
							values: [value],
						},
					],
				}).status;
			expect(preview("9007199254740992")).toBe("rejected");
			expect(preview("1.5")).toBe("rejected");
			expect(preview("")).toBe("ready");
			expect(preview("-2")).toBe("ready");
		} finally {
			p.close();
		}
	} finally {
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
				? Response.json({
						graph: { graphId: "g", revision: 0, capabilities: {} },
						snapshot: { source: "", steps: [], logs: [] },
					})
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

it("refreshes missing controls on a heartbeat only for the confirmed graph and revision", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.useFakeTimers();
	const graph = { graphId: "g", revision: 1, nodes: [], capabilities: {} };
	const ready = {
		...graph,
		nodes: [{ id: "card", parameters: { label: "take" } }],
	};
	const replies = [
		{ ...ready, graphId: "other" },
		{ ...ready, revision: 0 },
		ready,
	];
	vi.stubGlobal("fetch", async (url: string) =>
		Response.json(
			url.endsWith("/status")
				? { graph: replies.shift() }
				: { graph, snapshot: { source: "confirmed", steps: [], logs: [] } },
		),
	);
	try {
		const { providers } = await import("./projects");
		const project = providers.enso?.connect(vi.fn());
		if (!project) throw Error("Missing provider");
		try {
			await project.readWorkflow();
			const notify = vi.fn();
			project.subscribe(notify);
			await vi.advanceTimersByTimeAsync(10000);
			expect(notify).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(5000);
			expect(project.readGraph()).toEqual(ready);
			expect(project.read().source).toBe("confirmed");
			expect(notify).toHaveBeenCalledTimes(1);
		} finally {
			project.close();
		}
	} finally {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("keeps a project open when an older server rejects the control revision", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.useFakeTimers();
	const graph = { graphId: "g", revision: 1, nodes: [], capabilities: {} };
	const polls: string[] = [];
	let healthy = true;
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (!url.endsWith("/status"))
			return Response.json({
				graph,
				snapshot: { source: "confirmed", steps: [], logs: [] },
			});
		const body = String(options.body);
		polls.push(body);
		return Response.json({}, { status: healthy && body === "{}" ? 200 : 400 });
	});
	try {
		const { providers } = await import("./projects");
		const lost = vi.fn();
		const project = providers.enso?.connect(lost);
		if (!project) throw Error("Missing provider");
		try {
			await project.readWorkflow();
			await vi.advanceTimersByTimeAsync(10000);
			expect(lost).not.toHaveBeenCalled();
			expect(polls).toEqual(['{"revision":1}', "{}", '{"revision":1}', "{}"]);
			healthy = false;
			await vi.advanceTimersByTimeAsync(5000);
			expect(lost).toHaveBeenCalledOnce();
			expect(polls).toHaveLength(6);
		} finally {
			project.close();
		}
	} finally {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("keeps edit menus when a search returns browse-only components", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { editSource: true, createSource: true },
		nodes: [],
	};
	const entry = { key: "new", name: "new", arguments: [], defaults: [] };
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) =>
		Response.json(
			!url.endsWith("/discover")
				? { graph, snapshot: { source: "", steps: [], logs: [] } }
				: JSON.parse(String(options.body)).search
					? {
							kind: "components",
							version: 1,
							components: [
								{ ...entry, key: "far", unavailable: "Browse only." },
							],
						}
					: { kind: "components", version: 1, components: [entry] },
		),
	);
	try {
		const { providers } = await import("./projects");
		const project = providers.enso?.connect();
		if (!project) throw Error("Missing provider");
		try {
			await project.readWorkflow();
			const query = {
				graphId: "g",
				revision: 1,
				context: { kind: "source" as const },
			};
			await project.discovery.discover(query);
			const found = await project.discovery.discover({
				...query,
				search: { text: "far", version: 1 },
			});
			expect(found).toMatchObject({ components: [{ key: "far" }] });
			const preview = (operationId: string) =>
				project.previewGraphEdit({
					graphId: "g",
					baseRevision: 1,
					commands: [{ kind: "create", operationId, name: "x", values: [] }],
				}).status;
			expect(preview("new")).toBe("ready");
			expect(preview("far")).toBe("rejected");
		} finally {
			project.close();
		}
	} finally {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it.each([
	"first pending",
	"second pending",
	"newer retry",
	"older success",
	"configure",
])("keeps the latest usable discovery result: %s", async (order) => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { editSource: true, createSource: true },
		nodes: [],
	};
	let release!: (r: Response) => void;
	let reads = 0;
	vi.stubGlobal("fetch", async (url: string) => {
		if (!url.endsWith("/discover"))
			return Response.json({
				graph,
				snapshot: { source: "", steps: [], logs: [] },
			});
		if (++reads === (order === "second pending" ? 2 : 1)) {
			return new Promise<Response>((done) => {
				release = done;
			});
		}
		if (order === "newer retry")
			return Response.json({
				kind: "unavailable",
				retryable: true,
				message: "waiting",
			});
		return Response.json({
			kind: "components",
			components: [{ key: order === "configure" ? "existing" : "fresh" }],
		});
	});
	const { providers } = await import("./projects");
	const project = providers.enso?.connect();
	if (!project) throw Error();
	try {
		await project.readWorkflow();
		const query = {
			graphId: "g",
			revision: 1,
			context: { kind: "source" as const },
		};
		const old = project.discovery.discover(query);
		const second = project.discovery.discover(
			order === "configure"
				? { ...query, context: { kind: "source", configureNodeId: "existing" } }
				: query,
		);
		if (order === "second pending") await old;
		else {
			await second;
			release(
				Response.json(
					order === "first pending"
						? { kind: "unavailable", retryable: true, message: "waiting" }
						: {
								kind: "components",
								components: [
									{ key: order === "older success" ? "obsolete" : "fresh" },
								],
							},
				),
			);
			expect(await old).toMatchObject({
				kind: "components",
				components: [{ key: "fresh" }],
			});
		}
		expect(
			await project.previewGraphEdit({
				graphId: "g",
				baseRevision: 1,
				commands: [
					{ kind: "create", operationId: "fresh", name: "x", values: [] },
				],
			}),
		).toMatchObject({ status: "ready" });
		if (order === "second pending") {
			release(Response.json({ kind: "components", components: [] }));
			await second;
		}
	} finally {
		project.close();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("keeps the last confirmed Code readable without reopening the project", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	let opens = 0;
	vi.stubGlobal("fetch", async (url: string) => {
		if (url.endsWith("/open") && ++opens > 1)
			return new Response(null, { status: 503 });
		const committed = url.endsWith("/commit");
		return Response.json({
			graph: {
				graphId: "demo",
				revision: committed ? 2 : 1,
				capabilities: { editSource: true },
			},
			status: "committed",
			snapshot: { source: committed ? "mine" : "old", logs: [], steps: [] },
		});
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Missing local provider");
		expect(local.lastConfirmed?.()).toBeUndefined();
		const first = local.connect();
		await first.readWorkflow();
		await first.applySource("mine", 1);
		first.close();
		const next = local.connect();
		await expect(next.readWorkflow()).rejects.toThrow();
		next.close();
		expect(local.lastConfirmed?.()?.source).toBe("mine");
		expect(opens).toBe(2);
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("recovers saved Code whose commit reply was lost when it cannot reopen", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	let opens = 0;
	const keys = new Set<string | null>();
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		keys.add(new Headers(init.headers).get("X-Studio-Project"));
		if (url.endsWith("/commit")) throw new TypeError("reply lost");
		if (url.endsWith("/source")) {
			expect(init.signal).toBeInstanceOf(AbortSignal);
			return Response.json({ source: "saved" });
		}
		if (url.endsWith("/open") && ++opens > 1)
			return new Response(null, { status: 503 });
		return Response.json({
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			snapshot: { source: "old", logs: [], steps: [] },
		});
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Missing local provider");
		const first = local.connect();
		await first.readWorkflow();
		await expect(first.applySource("saved", 1)).rejects.toThrow(/lost/i);
		first.close();
		const next = local.connect();
		await expect(next.readWorkflow()).rejects.toThrow(/could not open/i);
		next.close();
		expect(local.lastConfirmed?.()?.source).toBe("saved");
		expect(keys.size).toBe(1);
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("ignores an open reply that arrives after its connection closed", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const reply = (source: string) =>
		Response.json({
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			status: "committed",
			snapshot: { source, logs: [], steps: [] },
		});
	let release!: (response: Response) => void;
	const late = new Promise<Response>((resolve) => {
		release = resolve;
	});
	let opens = 0;
	vi.stubGlobal("fetch", async (url: string) => {
		if (url.endsWith("/open") && ++opens === 1) return late;
		return reply(url.endsWith("/commit") ? "newer" : "old");
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Missing local provider");
		const first = local.connect();
		const opening = first.readWorkflow();
		await vi.waitFor(() => expect(opens).toBe(1));
		first.close();
		const next = local.connect();
		await next.readWorkflow();
		await next.applySource("newer", 1);
		release(reply("old"));
		await expect(opening).rejects.toThrow(/closed/i);
		expect(local.lastConfirmed?.()?.source).toBe("newer");
		next.close();
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("keeps the confirmed snapshot when saved Code matches and ignores a late saved reply", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	let opens = 0;
	let reads = 0;
	let release!: (response: Response) => void;
	const late = new Promise<Response>((resolve) => {
		release = resolve;
	});
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		if (url.endsWith("/source"))
			return ++reads === 1 ? Response.json({ source: "first" }) : late;
		if (url.endsWith("/open") && [2, 3].includes(++opens))
			return new Response(null, { status: 503 });
		return Response.json({
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			status: "committed",
			snapshot: {
				source: url.endsWith("/commit")
					? JSON.parse(String(init.body)).commands[0].source
					: "old",
				logs: [],
				steps: [],
			},
		});
	});
	try {
		const { providers } = await import("./projects");
		const local = providers.enso;
		if (!local) throw Error("Missing local provider");
		const first = local.connect();
		await first.readWorkflow();
		await first.applySource("first", 1);
		first.close();
		const confirmed = local.lastConfirmed?.();
		const second = local.connect();
		await expect(second.readWorkflow()).rejects.toThrow(/could not open/i);
		second.close();
		expect(local.lastConfirmed?.()).toBe(confirmed);
		const third = local.connect();
		const failed = third.readWorkflow().catch(String);
		await vi.waitFor(() => expect(reads).toBe(2));
		third.close();
		const fourth = local.connect();
		await fourth.readWorkflow();
		await fourth.applySource("newer", 1);
		release(Response.json({ source: "first" }));
		expect(await failed).toMatch(/could not open/i);
		expect(local.lastConfirmed?.()?.source).toBe("newer");
		fourth.close();
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("pages exact saved keys across UTF-8 request limits", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const sizes: number[] = [];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (!url.endsWith("/discover")) return Response.json({});
		const json = String(options.body);
		sizes.push(new TextEncoder().encode(json).length);
		const { search } = JSON.parse(json);
		expect(search.version).toBe(7);
		return Response.json({
			kind: "components",
			version: 7,
			components: search.keys.slice(0, 40).map((key: string) => ({ key })),
		});
	});
	try {
		const { providers } = await import("./projects");
		const project = providers.enso?.connect();
		if (!project) throw Error("Missing project");
		const keys = Array.from({ length: 86 }, (_, i) => i + "é".repeat(800));
		expect(
			await project.discovery.discover({
				graphId: "g",
				revision: 1,
				context: { kind: "source" },
				search: { text: "", keys, offset: 1 },
			}),
		).toMatchObject({ kind: "unavailable" });
		expect(sizes).toHaveLength(0);
		const found: string[] = [];
		let offset: number | undefined = 0;
		do {
			const result = await project.discovery.discover({
				graphId: "g",
				revision: 1,
				context: { kind: "source" },
				search: { text: "", version: 7, keys, offset },
			});
			if (result.kind !== "components") throw Error(result.kind);
			found.push(...result.components.map((c) => c.key));
			offset = result.next;
		} while (offset !== undefined && sizes.length < 10);
		expect(found).toEqual(keys);
		expect(sizes.length).toBeGreaterThan(2);
		expect(Math.max(...sizes)).toBeLessThanOrEqual(65536);
		project.close();
	} finally {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it.each(["headers", "body"])(
	"retries a dropped search page at %s without losing the Enso session",
	async (stage) => {
		vi.stubEnv("STUDIO_LOCAL", "1");
		const lost = vi.fn();
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json({
					kind: "components",
					version: 7,
					components: [],
					next: 40,
				}),
			)
			.mockImplementationOnce(async () => {
				if (stage === "headers") throw new TypeError("Failed to fetch");
				return {
					ok: true,
					json: async () => {
						throw new TypeError("Body interrupted");
					},
				};
			})
			.mockResolvedValueOnce(
				Response.json({ kind: "components", version: 7, components: [] }),
			)
			.mockResolvedValue(Response.json({}));
		vi.stubGlobal("fetch", fetch);
		try {
			const { providers } = await import("./projects");
			const project = providers.enso?.connect(lost);
			if (!project) throw Error("Missing project");
			try {
				const page = (offset: number) =>
					project.discovery.discover({
						graphId: "g",
						revision: 1,
						context: { kind: "source" },
						search: { text: "table", offset, version: 7 },
					});
				expect(await page(0)).toMatchObject({ next: 40 });
				await expect(page(40)).rejects.toThrow(/try again/i);
				expect(lost).not.toHaveBeenCalled();
				expect(await page(40)).toMatchObject({ kind: "components" });
			} finally {
				project.close();
			}
		} finally {
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
	},
);

it("loads live argument controls only with consent on the current editable graph", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi
		.spyOn(window, "confirm")
		.mockReturnValueOnce(false)
		.mockReturnValue(true);
	const calls: unknown[] = [];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (url.endsWith("/discover")) {
			calls.push(JSON.parse(String(options.body)));
			return Response.json({ kind: "controls", arguments: [] });
		}
		return Response.json({
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			snapshot: { source: "", steps: [], logs: [] },
		});
	});
	const { providers } = await import("./projects");
	const p = providers.enso?.connect();
	if (!p) throw Error("Missing provider");
	try {
		await p.readWorkflow();
		const q = {
			graphId: "g",
			revision: 1,
			context: {
				kind: "append" as const,
				producer: { nodeId: "a", portId: "out" },
			},
			controls: { key: "filter", feeds: [] },
		};
		// @ts-expect-error Control requests must be rejected even from untyped callers.
		expect(await p.discovery.discover(q)).toMatchObject({
			kind: "unavailable",
		});
		expect(calls).toHaveLength(0);
		expect(confirm).not.toHaveBeenCalled();
		if (!p.discovery.controls) throw Error("Missing controls");
		expect((await p.discovery.controls({ ...q, revision: 0 })).kind).toBe(
			"conflict",
		);
		expect((await p.discovery.controls(q)).kind).toBe("unavailable");
		expect(calls).toHaveLength(0);
		expect((await p.discovery.controls(q)).kind).toBe("controls");
		expect(calls).toEqual([q]);
	} finally {
		p.close();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("does not advertise live controls for restricted graphs", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubGlobal("fetch", async () =>
		Response.json({
			graph: {
				graphId: "g",
				revision: 1,
				capabilities: { createSource: true },
			},
			snapshot: { source: "", steps: [], logs: [] },
		}),
	);
	const { providers } = await import("./projects");
	const p = providers.enso?.connect();
	if (!p) throw Error("Missing provider");
	try {
		await p.readWorkflow();
		expect(p.discovery.controls).toBeUndefined();
	} finally {
		p.close();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("reports control generations and forwards cancellation without losing the project", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.useFakeTimers();
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const lost = vi.fn();
	const abort = new AbortController();
	let signal: RequestInit["signal"];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (url.endsWith("/discover")) {
			signal = options.signal;
			abort.abort();
			throw abort.signal.reason;
		}
		if (url.endsWith("/status"))
			return Response.json({ controlVersion: "ready:2" });
		return Response.json({
			status: "committed",
			controlVersion: url.endsWith("/commit") ? "ready:3" : "ready:1",
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			snapshot: { source: "", steps: [], logs: [] },
		});
	});
	const { providers } = await import("./projects");
	const p = providers.enso?.connect(lost);
	if (!p) throw Error("Missing provider");
	try {
		await p.readWorkflow();
		const watch = p.discovery.controlUpdates;
		expect(watch?.read()).toBe("ready:1");
		const notify = vi.fn();
		const stop = watch?.subscribe(notify);
		await vi.advanceTimersByTimeAsync(5000);
		expect(notify).toHaveBeenCalledOnce();
		expect(watch?.read()).toBe("ready:2");
		// An edit's reply carries the new generation, so choices load once.
		await p.commitGraphEdit({ graphId: "g", baseRevision: 1, commands: [] });
		expect(watch?.read()).toBe("ready:3");
		expect(notify).toHaveBeenCalledTimes(2);
		stop?.();
		await p.discovery
			.controls?.(
				{
					graphId: "g",
					revision: 1,
					context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
					controls: { key: "filter", feeds: [] },
				},
				abort.signal,
			)
			.catch(() => {});
		expect(signal?.aborted).toBe(true);
		expect(lost).not.toHaveBeenCalled();
	} finally {
		p.close();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.useRealTimers();
	}
});

it("reserves HTTP capacity for status while controls stall and cancels queued requests", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.useFakeTimers();
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const lost = vi.fn();
	let statuses = 0;
	const sent: string[] = [];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (url.endsWith("/discover")) {
			sent.push(JSON.parse(String(options.body)).controls.key);
			return new Promise((_, reject) =>
				options.signal?.addEventListener("abort", () =>
					reject(Error("cancelled")),
				),
			);
		}
		if (url.endsWith("/status")) statuses++;
		return Response.json({
			graph: { graphId: "g", revision: 1, capabilities: { editSource: true } },
			snapshot: { source: "", steps: [], logs: [] },
		});
	});
	const { providers } = await import("./projects");
	const p = providers.enso?.connect(lost);
	if (!p) throw Error("Missing provider");
	try {
		await p.readWorkflow();
		const signals = Array.from({ length: 6 }, () => new AbortController());
		const jobs = signals.map((a, i) =>
			p.discovery
				.controls?.(
					{
						graphId: "g",
						revision: 1,
						context: {
							kind: "append",
							producer: { nodeId: "a", portId: "out" },
						},
						controls: { key: String(i), feeds: [] },
					},
					a.signal,
				)
				.catch(() => {}),
		);
		await vi.advanceTimersByTimeAsync(5000);
		expect(sent.length).toBeLessThanOrEqual(2);
		expect(statuses).toBe(1);
		signals[2]?.abort();
		await jobs[2];
		signals[0]?.abort();
		await vi.advanceTimersByTimeAsync(1);
		expect(sent).not.toContain("2");
		expect(sent).toContain("3");
		// Waiting behind stalled cards does not use up a card's own deadline.
		await vi.advanceTimersByTimeAsync(10000);
		expect(sent).toContain("5");
		await vi.advanceTimersByTimeAsync(10000);
		await Promise.all(jobs);
		expect(lost).not.toHaveBeenCalled();
	} finally {
		p.close();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.useRealTimers();
	}
});

it("does not read a selected file before consent or for a stale edit", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
	const fetch = vi.fn(async () =>
		Response.json({
			graph: { graphId: "g", revision: 2, capabilities: { editSource: true } },
			snapshot: { source: "", steps: [], logs: [] },
		}),
	);
	vi.stubGlobal("fetch", fetch);
	const { providers } = await import("./projects");
	const p = providers.enso?.connect();
	if (!p) throw Error("Missing provider");
	try {
		await p.readWorkflow();
		const file = {
			name: "orders.csv",
			size: 2,
			arrayBuffer: vi.fn(async () => new ArrayBuffer(2)),
		};
		const edit = {
			graphId: "g",
			baseRevision: 2,
			commands: [
				{
					kind: "create" as const,
					name: "orders",
					operationId: "read",
					values: ["Selected CSV"],
				},
			],
			attachment: { index: 0, file },
		};
		expect((await p.commitGraphEdit(edit)).status).toBe("rejected");
		confirm.mockReturnValue(true);
		expect((await p.commitGraphEdit({ ...edit, baseRevision: 1 })).status).toBe(
			"conflict",
		);
		expect(file.arrayBuffer).not.toHaveBeenCalled();
		expect(fetch).toHaveBeenCalledOnce();
		fetch.mockResolvedValueOnce(
			Response.json({
				graph: {
					graphId: "g",
					revision: 3,
					capabilities: { editSource: true },
				},
				snapshot: { source: "", steps: [], logs: [] },
			}),
		);
		file.arrayBuffer.mockImplementationOnce(async () => {
			await p.readWorkflow();
			return new ArrayBuffer(2);
		});
		expect((await p.commitGraphEdit(edit)).status).toBe("conflict");
		expect(fetch).toHaveBeenCalledTimes(2);
	} finally {
		p.close();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("keeps the blank project separate from Enso tables across reopen", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubEnv("STUDIO_BLANK", "1");
	const bodies: unknown[] = [];
	const keys: string[] = [];
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (url.endsWith("/open")) {
			bodies.push(JSON.parse(String(options.body)));
			keys.push(new Headers(options.headers).get("X-Studio-Project") ?? "");
		}
		return Response.json({
			graph: { graphId: "demo", revision: 0, capabilities: {} },
			snapshot: { source: "", logs: [], steps: [] },
		});
	});
	try {
		const { providers } = await import("./projects");
		for (const provider of [providers.blank, providers.enso, providers.blank]) {
			if (!provider) throw Error("Missing project");
			const p = provider.connect();
			try {
				await p.readWorkflow();
			} finally {
				p.close();
			}
		}
		expect(bodies).toEqual([{ blank: true }, {}, { blank: true }]);
		expect(keys).toHaveLength(3);
		expect(keys[0]).not.toBe(keys[1]);
		expect(keys[0]).toBe(keys[2]);
	} finally {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	}
});

it("keeps last saved Code and recovery advice separate for each project", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubEnv("STUDIO_BLANK", "1");
	let failing = false;
	vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
		if (failing && url.endsWith("/undo")) throw Error("offline");
		const { blank } = JSON.parse(String(options.body));
		return Response.json({
			graph: { graphId: "g", revision: 0, capabilities: { editSource: true } },
			snapshot: { source: blank ? "blank" : "tables", logs: [], steps: [] },
		});
	});
	try {
		const { providers } = await import("./projects");
		const { blank, enso } = providers;
		if (!blank || !enso) throw Error("Missing project");
		const first = blank.connect(() => {});
		await first.readWorkflow();
		expect(blank.lastConfirmed?.()?.source).toBe("blank");
		expect(enso.lastConfirmed?.()).toBeUndefined();
		failing = true;
		await expect(first.history("undo")).rejects.toThrow(
			"reopen Blank Enso project from File",
		);
		first.close();
		const second = enso.connect();
		await second.readWorkflow();
		second.close();
		expect(enso.lastConfirmed?.()?.source).toBe("tables");
		expect(blank.lastConfirmed?.()?.source).toBe("blank");
	} finally {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	}
});

it("explains a selected file that can no longer be read", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const fetch = vi.fn(async (_url: string) =>
		Response.json({
			graph: { graphId: "g", revision: 0, capabilities: { editSource: true } },
			snapshot: { source: "", steps: [], logs: [] },
		}),
	);
	vi.stubGlobal("fetch", fetch);
	try {
		const { providers } = await import("./projects");
		const p = providers.enso?.connect();
		if (!p) throw Error("Missing provider");
		await p.readWorkflow();
		const file = new File(["A"], "moved.csv");
		file.arrayBuffer = () => Promise.reject(Error("NotFoundError"));
		const result = await p.commitGraphEdit({
			graphId: "g",
			baseRevision: 0,
			commands: [],
			attachment: { index: 0, file },
		});
		expect(result).toEqual({
			status: "rejected",
			message: "Could not read that file. Choose it again.",
		});
		expect(fetch.mock.calls.some(([url]) => url.endsWith("/commit"))).toBe(
			false,
		);
		p.close();
	} finally {
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});

it("asks before reopening only the project whose Code may have been saved", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubEnv("STUDIO_BLANK", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	vi.stubGlobal("fetch", async () =>
		Response.json({
			status: "unchanged",
			graph: { graphId: "g", revision: 0, capabilities: { editSource: true } },
			snapshot: { source: "", logs: [], steps: [] },
		}),
	);
	try {
		const { providers } = await import("./projects");
		const { blank, enso } = providers;
		if (!blank || !enso) throw Error("Missing project");
		const edited = blank.connect();
		await edited.readWorkflow();
		await edited.applySource("main = 1", 0);
		edited.close();
		confirm.mockClear();
		const untouched = enso.connect();
		await untouched.readWorkflow();
		untouched.close();
		expect(confirm).not.toHaveBeenCalled();
		const reopened = blank.connect();
		await reopened.readWorkflow();
		reopened.close();
		expect(confirm).toHaveBeenCalledOnce();
	} finally {
		confirm.mockRestore();
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	}
});

it("offers the blank project only when the server allows editing", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubEnv("STUDIO_BLANK", "");
	try {
		const { providers } = await import("./projects");
		expect(Object.keys(providers)).toEqual(["enso"]);
	} finally {
		vi.unstubAllEnvs();
	}
});

it("keeps the project when an older server refuses live choices", async () => {
	vi.stubEnv("STUDIO_LOCAL", "1");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const lost = vi.fn();
	vi.stubGlobal("fetch", async (url: string) =>
		url.endsWith("/discover")
			? new Response("{}", { status: 400 })
			: Response.json({
					graph: {
						graphId: "g",
						revision: 1,
						capabilities: { editSource: true },
					},
					snapshot: { source: "", steps: [], logs: [] },
				}),
	);
	const { providers } = await import("./projects");
	const p = providers.enso?.connect(lost);
	if (!p) throw Error("Missing provider");
	try {
		await p.readWorkflow();
		const answer = await p.discovery.controls?.({
			graphId: "g",
			revision: 1,
			context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
			controls: { key: "filter", feeds: [] },
		});
		expect(answer).toMatchObject({ kind: "unavailable", retryable: false });
		expect(lost).not.toHaveBeenCalled();
	} finally {
		p.close();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	}
});
