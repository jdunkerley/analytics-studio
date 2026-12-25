import {
	canEdit,
	createStudioSession,
	type DiscoveryContext,
	type GraphCommand,
	type SessionCore,
} from "@analytics-studio/sdk";
import {
	editingContract,
	readingContract,
} from "@analytics-studio/sdk/session-contract";
import { expect, it, onTestFinished, vi } from "vitest";
import type { Project, Provider } from "./projects";
import { ensoDouble } from "./test/enso-double";

const original = "trips = table\nrides = table\ncount = trips.row_count";
const changed = original + "\nextra = 1";
const later = original + "\nextra = 22";

/** Open the real client and adapter against the double. */
async function open(
	options?: Parameters<typeof ensoDouble>[0],
	name: "enso" | "blank" = "enso",
) {
	vi.resetModules();
	vi.stubEnv("STUDIO_LOCAL", "1");
	const server = ensoDouble(options);
	vi.stubGlobal("fetch", server.fetch);
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	onTestFinished(async () => {
		await server.stop();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
	const { providers } = await import("./projects");
	const { openEnsoSession } = await import("./enso-session");
	const provider = providers[name];
	if (!provider) throw Error("Missing local provider");
	const session = await openEnsoSession(provider);
	onTestFinished(() => session.close());
	return { session, server, confirm };
}
/** A session, and the client below it for writes that the session does not send. */
async function openWithClient(provider: Provider) {
	const { openEnsoSession } = await import("./enso-session");
	let project: Project | undefined;
	const session = await openEnsoSession({
		...provider,
		connect(onLost) {
			project = provider.connect(onLost);
			return project;
		},
	});
	if (!project) throw Error("Expected a connection");
	return { project, session };
}
async function openCode() {
	const opened = await open();
	const { source: code } = opened.session;
	if (!code) throw Error("Expected editable Code");
	return { ...opened, code };
}
function request(session: SessionCore, ...commands: GraphCommand[]) {
	const { graphId, revision } = session.read().graph;
	return { graphId, baseRevision: revision, commands };
}
const rename = (name: string): GraphCommand => ({
	kind: "rename",
	nodeId: "node-1",
	name,
});
/** Every state announced from now on, reduced to what a user could notice. */
function watch(session: SessionCore) {
	const seen: unknown[] = [];
	session.subscribe(() => {
		const { pending, draft, document } = session.read();
		seen.push([pending?.kind, draft?.status, document?.source]);
	});
	return seen;
}

readingContract("Enso", async () => (await open()).session);
readingContract(
	"Enso preview",
	async () => (await open({ editable: false })).session,
);
function editing(
	session: SessionCore,
	{ server }: Awaited<ReturnType<typeof open>>,
) {
	let count = 0;
	return {
		session,
		failedEvaluation: "rejects" as const,
		edit: () => request(session, rename("orders" + ++count)),
		refused: () =>
			request(session, { kind: "setValue", nodeId: "node-1", value: 1 }),
		hold: server.hold,
		lose: server.drop,
		code: () => [changed, later] as const,
		released: () => server.sent("close").length,
	};
}
editingContract("Enso", async () => {
	const opened = await open();
	return editing(opened.session, opened);
});
editingContract("Studio over Enso", async () => {
	const opened = await open({ source: original + "\nrest = trips.drop 2" });
	const session = createStudioSession(opened.session);
	const card = session.read().graph.nodes.find((n) => n.name === "rest");
	return {
		...editing(session, opened),
		cards: {
			session,
			change: () => session.calls.change(card?.id ?? "", 0, "1"),
		},
	};
});

it("describes what trusted editing and the restricted preview allow", async () => {
	const { session } = await open();
	expect(session.read().capabilities).toEqual({
		code: "draft",
		execution: true,
		history: true,
		createSource: true,
		append: true,
		configure: true,
		rename: true,
		setExpression: true,
		connect: true,
	});
	expect(session.read().authorized).toBe(false);
	const preview = (await open({ editable: false })).session;
	expect(preview.read().capabilities).toEqual({
		code: "read",
		execution: true,
		history: true,
		append: true,
		configure: true,
	});
	expect(preview.source).toBeUndefined();
	expect(preview.consent).toBeUndefined();
	expect(preview.read()).not.toHaveProperty("authorized");
});
it("shows each step's result on its graph output", async () => {
	const { results, graph, document } = (await open()).session.read();
	expect(results?.outputs.map((o) => o.output.nodeId)).toEqual(
		graph.nodes.map((n) => n.id),
	);
	expect(document?.source).toBe(original);
});
it("sends nothing and never waits when consent is declined", async () => {
	const { session, server, confirm, code } = await openCode();
	confirm.mockReturnValue(false);
	const seen = watch(session);
	const before = session.read();
	expect(await session.commit(request(session, rename("orders")))).toEqual({
		status: "rejected",
		message: "Execution cancelled.",
	});
	expect(session.read()).toBe(before);
	expect(seen).toEqual([]);
	code.change(changed);
	expect(await code.submit()).toEqual({
		status: "rejected",
		message: "Execution cancelled.",
	});
	expect(seen.map((s) => (s as unknown[])[1])).toEqual(["editing", "invalid"]);
	expect(session.read().authorized).toBe(false);
	expect(server.sent("commit")).toEqual([]);
});
it("sends nothing and never waits when it can refuse an edit itself", async () => {
	const { session, server, confirm } = await open();
	const seen = watch(session);
	const edit = request(session, {
		kind: "create",
		operationId: "unknown",
		name: " ",
		values: [],
	});
	expect(await session.commit(edit)).toEqual(await session.preview(edit));
	expect(seen).toEqual([]);
	expect(confirm).not.toHaveBeenCalled();
	expect(server.sent("commit")).toEqual([]);
});
it("sends nothing and never waits when an edit is too large", async () => {
	const { session, server, confirm, code } = await openCode();
	const seen = watch(session);
	const result = await session.commit(
		request(session, {
			kind: "setExpression",
			nodeId: "node-1",
			expression: "x".repeat(65536),
		}),
	);
	expect(result).toMatchObject({
		status: "rejected",
		message: expect.stringMatching(/too large/),
	});
	expect(seen).toEqual([]);
	code.change("x".repeat(65536));
	expect((await code.submit()).status).toBe("rejected");
	expect(seen.map((s) => (s as unknown[])[1])).toEqual(["editing", "invalid"]);
	expect(confirm).not.toHaveBeenCalled();
	expect(server.sent("commit")).toEqual([]);
});
it("announces consent once, whether asked for directly or by an edit", async () => {
	const { session, confirm } = await open();
	let notified = 0;
	session.subscribe(() => {
		notified++;
	});
	confirm.mockReturnValueOnce(false);
	expect(session.consent?.authorize()).toBe(false);
	expect(notified).toBe(0);
	expect(session.consent?.authorize()).toBe(true);
	expect(session.read().authorized).toBe(true);
	expect(session.consent?.authorize()).toBe(true);
	expect(notified).toBe(1);
	expect(confirm).toHaveBeenCalledTimes(2);

	const second = (await open()).session;
	const write = second.commit(request(second, rename("orders")));
	expect(second.read()).toMatchObject({
		authorized: true,
		pending: { kind: "edit", nodeId: "node-1" },
	});
	await write;
});
it("sends exactly the requests that the client sends without the adapter", async () => {
	const producer = { nodeId: "node-1", portId: "result" };
	const sent = ({ server }: Awaited<ReturnType<typeof open>>, id: string) =>
		JSON.parse(JSON.stringify(server.requests).replaceAll(id, "graph"));

	const adapted = await openCode();
	const { session, code } = adapted;
	const { graphId } = session.read().graph;
	const context = { kind: "append", producer } as const;
	await session.discover({ graphId, revision: 0, context });
	await session.commit(request(session, rename("orders")));
	await session.undo();
	await session.redo();
	code.change("only = 1");
	await code.submit();
	session.close();

	const direct = await open();
	direct.session.close();
	direct.server.requests.length = 0;
	const { providers } = await import("./projects");
	const project = providers.enso?.connect();
	if (!project) throw Error("Missing local provider");
	await project.readWorkflow();
	const graph = project.readGraph();
	await project.discovery.discover({
		graphId: graph.graphId,
		revision: 0,
		context,
	});
	await project.commitGraphEdit({
		graphId: graph.graphId,
		baseRevision: 0,
		commands: [rename("orders")],
	});
	await project.history("undo");
	await project.history("redo");
	await project.applySource("only = 1", 3);
	project.close();

	const expected = sent(direct, graph.graphId);
	expect(expected.map((r: { method: string }) => r.method)).toEqual([
		"open",
		"discover",
		"commit",
		"undo",
		"redo",
		"commit",
		"close",
	]);
	expect(sent(adapted, graphId)).toEqual(expected);
});
it.each(["commit", "undo"] as const)(
	"has to be reopened after a conflict that only the server can see (%s)",
	async (write) => {
		const { session, server } = await open();
		await session.commit(request(session, rename("orders")));
		const { graph } = session.read();
		const seen: unknown[] = [];
		session.subscribe(() => {
			const { connection, pending } = session.read();
			seen.push([connection, pending?.kind]);
		});
		server.conflict();
		// The server refused it, so nothing was saved and the outcome is known.
		const refused = {
			status: "rejected",
			message:
				"Connection lost. Switch projects and reopen Enso tables from File.",
		};
		expect(
			write === "commit"
				? await session.commit(request(session, rename("other")))
				: await session.undo(),
		).toEqual(refused);
		expect(seen).toEqual([
			["open", write === "commit" ? "edit" : "history"],
			["lost", undefined],
		]);
		expect(session.read().graph).toBe(graph);
		expect(canEdit(session.read())).toBe(false);
		const { length } = server.sent("commit");
		expect(await session.commit(request(session, rename("other")))).toEqual(
			refused,
		);
		expect(server.sent("commit")).toHaveLength(length);
	},
);
it.each(["commit", "undo"] as const)(
	"stays open when the server is busy with Code that the session did not send (%s)",
	async (write) => {
		await open();
		const { providers } = await import("./projects");
		if (!providers.enso) throw Error("Missing local provider");
		const server = ensoDouble();
		vi.stubGlobal("fetch", server.fetch);
		const { project, session } = await openWithClient(providers.enso);
		onTestFinished(async () => {
			session.close();
			await server.stop();
		});
		await session.commit(request(session, rename("orders")));
		const { release } = server.hold();
		const running = project.applySource(changed, 1);
		await vi.waitFor(() => expect(server.sent("commit")).toHaveLength(2));
		expect(
			write === "commit"
				? await session.commit(request(session, rename("other")))
				: await session.undo(),
		).toEqual({ status: "rejected", message: "An edit is in progress." });
		expect(session.read()).toMatchObject({
			connection: "open",
			pending: undefined,
		});
		release();
		await running;
		expect(session.read().document?.source).toBe(changed);
		expect((await session.undo()).status).toBe("committed");
	},
);
it.each(["undo", "redo"] as const)(
	"does not call the server busy when Code lands before a step is answered (%s)",
	async (action) => {
		await open();
		const { providers } = await import("./projects");
		if (!providers.enso) throw Error("Missing local provider");
		const server = ensoDouble();
		let pass = () => {};
		const passed = new Promise<void>((done) => {
			pass = done;
		});
		vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
			if (url.endsWith("/" + action)) await passed;
			return server.fetch(url, init);
		});
		const { project, session } = await openWithClient(providers.enso);
		onTestFinished(async () => {
			session.close();
			await server.stop();
		});
		await session.commit(request(session, rename("orders")));
		if (action === "redo") {
			await session.undo();
		}
		const { revision } = session.read().graph;
		const { release } = server.hold();
		const running = project.applySource(changed, revision);
		const step = session[action]();
		release();
		await running;
		pass();
		// Nothing runs any more. The step was for the revision before the Code.
		expect(await step).toEqual({
			status: "conflict",
			revision: revision + 1,
		});
		expect(session.read().connection).toBe("open");
		expect((await session.undo()).status).toBe("committed");
	},
);
it("reports a conflict in Code that only the server can see and keeps the text", async () => {
	const { session, code, server } = await openCode();
	await session.commit(request(session, rename("orders")));
	code.change(changed);
	server.conflict();
	expect(await code.submit()).toEqual({ status: "conflict", revision: 1 });
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "conflict",
	});
	const { length } = server.sent("commit");
	expect((await code.submit()).status).toBe("conflict");
	expect(server.sent("commit")).toHaveLength(length);
});
it("keeps a write pending while refreshed controls arrive", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { session, server } = await open();
	const { graph } = session.read();
	server.refresh();
	// The status reply and the edit cross on the way.
	await vi.advanceTimersByTimeAsync(4999);
	vi.advanceTimersByTime(1);
	const { release } = server.hold();
	const write = session.commit(request(session, rename("orders")));
	await vi.waitFor(() => expect(session.read().graph).not.toBe(graph));
	expect(session.read().pending?.kind).toBe("edit");
	expect(session.read().graph.revision).toBe(0);
	release();
	expect((await write).status).toBe("committed");
});
it("returns only the outcome of an edit, not the whole project", async () => {
	const { session } = await open();
	expect(await session.commit(request(session, rename("orders")))).toEqual({
		status: "committed",
		revision: 1,
		description: "Rename step",
		affected: ["node-1"],
	});
});
/** A CSV whose contents arrive when the test says so. */
function selected() {
	let arrive!: (text: string) => void;
	let fail!: (error: Error) => void;
	const contents = new Promise<string>((resolve, reject) => {
		arrive = resolve;
		fail = reject;
	});
	const file = {
		name: "orders.csv",
		size: 4,
		arrayBuffer: async () =>
			new TextEncoder().encode(await contents).buffer as ArrayBuffer,
	};
	return { attachment: { index: 0, file }, arrive, fail };
}
it("shows an edit with a file as pending from before the file is read", async () => {
	const { session, server } = await open();
	const before = session.read();
	const { attachment, arrive } = selected();
	const edit = request(session, rename("orders"));
	const write = session.commit({ ...edit, attachment });
	expect(session.read().pending).toEqual({ kind: "edit", nodeId: "node-1" });
	expect(await session.commit(request(session, rename("other")))).toEqual({
		status: "conflict",
		revision: 0,
	});
	expect(server.sent("commit")).toEqual([]);
	arrive("a\n1\n");
	expect(await write).toEqual({
		status: "rejected",
		message: "The test double cannot store a file.",
	});
	expect(server.sent("commit")).toEqual([
		{
			method: "commit",
			body: { edit, index: 0, name: "orders.csv", file: "a\n1\n" },
		},
	]);
	expect(session.read().pending).toBeUndefined();
	expect(session.read().graph).toBe(before.graph);
});
it("sends nothing when a selected file cannot be read or consent is declined", async () => {
	const { session, server, confirm } = await open();
	const seen = watch(session);
	const edit = request(session, rename("orders"));
	confirm.mockReturnValueOnce(false);
	expect(
		await session.commit({ ...edit, attachment: selected().attachment }),
	).toEqual({ status: "rejected", message: "Execution cancelled." });
	expect(seen).toEqual([]);
	const { attachment, fail } = selected();
	const write = session.commit({ ...edit, attachment });
	fail(Error("Denied"));
	expect(await write).toMatchObject({
		status: "rejected",
		message: expect.stringMatching(/Could not read that file/),
	});
	expect(seen.map((s) => (s as unknown[])[0])).toEqual(["edit", undefined]);
	expect(server.sent("commit")).toEqual([]);
});
it("explains a connection lost while a selected file is read", async () => {
	const { session, server } = await open();
	const { graphId, revision } = session.read().graph;
	const { attachment, arrive } = selected();
	const write = session.commit({
		...request(session, rename("orders")),
		attachment,
	});
	server.disconnect();
	const producer = { nodeId: "node-1", portId: "result" };
	await session
		.controls?.({
			graphId,
			revision,
			context: { kind: "append", producer },
			controls: { key: "any", feeds: [] },
		})
		.catch(() => {});
	expect(session.read().connection).toBe("lost");
	arrive("a");
	expect(await write).toEqual({
		status: "rejected",
		message: expect.stringMatching(/^Connection lost/),
	});
});
it("names the project to reopen once the connection is lost", async () => {
	vi.stubEnv("STUDIO_BLANK", "1");
	const { session, server } = await open(undefined, "blank");
	server.disconnect();
	const edit = request(session, rename("orders"));
	const message =
		"Connection lost. Switch projects and reopen Blank Enso project from File.";
	expect(await session.commit(edit)).toEqual({ status: "unknown", message });
	expect(await session.commit(edit)).toEqual({ status: "rejected", message });
});
it("stays open when discovery fails on the way, and answers the next query", async () => {
	const { session, server } = await open();
	const { graphId, revision } = session.read().graph;
	const query = { graphId, revision, context: { kind: "source" } } as const;
	const before = session.read();
	vi.stubGlobal("fetch", async () => {
		throw new TypeError("Failed to fetch");
	});
	await expect(session.discover(query)).rejects.toThrow(/Try again/);
	expect(session.read()).toBe(before);
	expect(session.read().connection).toBe("open");
	vi.stubGlobal("fetch", server.fetch);
	expect((await session.discover(query)).kind).toBe("components");
});
it("shows undo and redo as pending while the engine runs them", async () => {
	const { session, server } = await open();
	await session.commit(request(session, rename("orders")));
	const { release } = server.hold();
	const undo = session.undo();
	expect(session.read().pending).toEqual({ kind: "history" });
	expect(await session.redo()).toEqual({ status: "conflict", revision: 1 });
	release();
	expect(await undo).toMatchObject({ status: "committed", revision: 2 });
	expect(session.read().pending).toBeUndefined();
});
it("explains a history step that failed and keeps the document", async () => {
	const { session, server } = await open();
	await session.commit(request(session, rename("orders")));
	const before = session.read();
	const { fail } = server.hold();
	const undo = session.undo();
	fail();
	expect(await undo).toEqual({
		status: "rejected",
		message: expect.stringMatching(/previous source was restored/),
	});
	expect(session.read().graph).toBe(before.graph);
	expect(session.read().history).toEqual(before.history);
	expect(canEdit(session.read())).toBe(true);
});
it("does not offer a restored revision, because Enso stays at the same one", async () => {
	const { session, server } = await open();
	const { fail } = server.hold();
	const write = session.commit(request(session, rename("orders")));
	fail();
	const result = await write;
	expect(result.status).toBe("rejected");
	expect(result).not.toHaveProperty("restored");
	expect(session.read().graph.revision).toBe(0);
});
it("shows a lost connection, keeps the document and refuses further edits", async () => {
	const { session, server } = await open();
	const { graph } = session.read();
	server.disconnect();
	const message =
		"Connection lost. Switch projects and reopen Enso tables from File.";
	const edit = request(session, rename("orders"));
	expect(await session.commit(edit)).toEqual({ status: "unknown", message });
	expect(session.read()).toMatchObject({ connection: "lost" });
	expect(session.read().pending).toBeUndefined();
	expect(session.read().graph).toBe(graph);
	const { length } = server.requests;
	expect(await session.commit(edit)).toEqual({ status: "rejected", message });
	expect(await session.preview(edit)).toEqual({ status: "rejected", message });
	expect(await session.undo()).toEqual({ status: "rejected", message });
	expect(
		await session.discover({
			graphId: graph.graphId,
			revision: 0,
			context: { kind: "source" },
		}),
	).toEqual({ kind: "unavailable", message });
	expect(server.requests).toHaveLength(length);
});
it("does not know the outcome of an edit that the server saved without an answer", async () => {
	const { session, server } = await open();
	const { release } = server.hold();
	const write = session.commit(request(session, rename("orders")));
	await vi.waitFor(() => expect(server.sent("commit")).toHaveLength(1));
	server.drop();
	expect((await write).status).toBe("unknown");
	release();
	await vi.waitFor(() => expect(server.saved()).toMatch(/^orders = /));
	expect(session.read().document?.source).toBe(original);
});
it("announces a lost connection before discovery fails", async () => {
	const { session, server } = await open();
	const { graphId, revision } = session.read().graph;
	server.disconnect();
	await expect(
		session.discover({ graphId, revision, context: { kind: "source" } }),
	).rejects.toThrow(/Connection lost/);
	expect(session.read().connection).toBe("lost");
});
it("answers insert discovery itself, because the server would end the session", async () => {
	const { session, server } = await open();
	const { graphId, revision } = session.read().graph;
	const result = await session.discover({
		graphId,
		revision,
		context: { kind: "insert", target: { nodeId: "node-3", portId: "self" } },
	});
	expect(result.kind).toBe("unavailable");
	expect(session.read().connection).toBe("open");
	expect(server.sent("discover")).toEqual([]);
});
it("answers for a card and an input itself, because the server knows neither query", async () => {
	const { session, server } = await open();
	const { graphId, revision } = session.read().graph;
	const ask = (context: DiscoveryContext) =>
		session.discover({ graphId, revision, context });
	const target = { nodeId: "node-3", portId: "self" };
	expect(await ask({ kind: "actions", nodeId: "node-3" })).toEqual({
		kind: "actions",
		choices: [],
	});
	const sources = await ask({ kind: "sources", target });
	if (sources.kind !== "sources") throw Error(sources.kind);
	expect(sources.choices.map((c) => [c.name, c.preview.status])).toEqual([
		["trips", "unchanged"],
		["rides", "ready"],
	]);
	const preview = (await open({ editable: false })).session;
	const { graph } = preview.read();
	const context = { kind: "sources", target } as const;
	expect(
		(
			await preview.discover({
				graphId: graph.graphId,
				revision: graph.revision,
				context,
			})
		).kind,
	).toBe("unavailable");
	expect(session.read().connection).toBe("open");
	expect(server.sent("discover")).toEqual([]);
});
it("follows refreshed controls at the same revision", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { session, server } = await open();
	const before = session.read();
	server.refresh();
	await vi.advanceTimersByTimeAsync(5000);
	await vi.waitFor(() => expect(session.read()).not.toBe(before));
	const after = session.read();
	expect(after.graph).not.toBe(before.graph);
	expect(after.graph.revision).toBe(before.graph.revision);
	expect(after.results?.revision).toBe(after.graph.revision);
	expect(server.sent("status")).toEqual([
		{ method: "status", body: { revision: 0 } },
	]);
});
/** A query for the live choices of a new `take` on the first table. */
async function takeQuery(session: SessionCore) {
	const { graphId, revision } = session.read().graph;
	const producer = { nodeId: "node-1", portId: "result" };
	const context = { kind: "append", producer } as const;
	const found = await session.discover({ graphId, revision, context });
	const take =
		found.kind === "components" &&
		found.components.find((c) => c.name === "take");
	if (!take) throw Error("Expected take.");
	const controls = { key: take.key, draftName: "take", feeds: [] };
	return { graphId, revision, context, controls };
}
const one = {
	name: "range",
	editor: {
		kind: "single",
		choices: [{ label: "One", value: "1", parameters: [] }],
	},
} as const;
it("looks up live choices once the user agrees to run code, and says that they did", async () => {
	const { session, server, confirm } = await open();
	server.offer([one]);
	const query = await takeQuery(session);
	const ask = () => session.controls?.(query);
	confirm.mockReturnValueOnce(false);
	expect(await ask()).toMatchObject({ kind: "unavailable" });
	expect(session.read().authorized).toBe(false);
	let notified = 0;
	session.subscribe(() => notified++);
	expect(await ask()).toEqual({ kind: "controls", arguments: [one] });
	expect(session.read().authorized).toBe(true);
	expect(notified).toBe(1);
});
it("offers no live choices in the restricted preview", async () => {
	const { session } = await open({ editable: false });
	expect(session.controls).toBeUndefined();
	expect(session.argumentForm).toBeUndefined();
	expect(session.read()).not.toHaveProperty("controlVersion");
});
it("announces when live choices must be asked for again", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { session, server } = await open();
	const { controlVersion } = session.read();
	expect(controlVersion).toBeTruthy();
	const seen: unknown[] = [];
	session.subscribe(() => seen.push(session.read().controlVersion));
	server.refresh();
	await vi.advanceTimersByTimeAsync(5000);
	await vi.waitFor(() =>
		expect(session.read().controlVersion).not.toBe(controlVersion),
	);
	expect(seen).toContain(session.read().controlVersion);
});
it("drops live choices that are outstanding when the session closes", async () => {
	const { session } = await open();
	const answer = session.controls?.(await takeQuery(session));
	session.close();
	expect(await answer).toEqual({ kind: "conflict" });
});
it("explains live choices once the connection is lost", async () => {
	const { session, server } = await open();
	const query = await takeQuery(session);
	server.disconnect();
	await session.commit(request(session, rename("orders")));
	expect(await session.controls?.(query)).toMatchObject({
		kind: "unavailable",
		message: expect.stringMatching(/^Connection lost/),
	});
});
it("submits Code as one announced step with its draft", async () => {
	const { session, code, server } = await openCode();
	expect(code.submitDelay).toBe(400);
	code.change(changed);
	const seen = watch(session);
	const { release } = server.hold();
	const submitted = code.submit();
	release();
	expect(await submitted).toMatchObject({ status: "committed", revision: 1 });
	expect(seen).toEqual([
		[undefined, "pending", original],
		[undefined, undefined, changed],
	]);
	expect(await code.submit()).toEqual({ status: "unchanged" });
});
it("announces new live choices with the Code that they arrive with", async () => {
	const { session, code, server } = await openCode();
	const { controlVersion } = session.read();
	code.change(changed);
	const seen: unknown[] = [];
	session.subscribe(() => {
		const { draft, document, controlVersion } = session.read();
		seen.push([draft?.status, document?.source, controlVersion]);
	});
	server.refresh();
	expect(await code.submit()).toMatchObject({ status: "committed" });
	const next = session.read().controlVersion;
	expect(next).not.toBe(controlVersion);
	expect(seen).toEqual([
		["pending", original, controlVersion],
		[undefined, changed, next],
	]);
});
it("announces new live choices while Code is still running", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { session, code, server } = await openCode();
	const { controlVersion } = session.read();
	server.refresh();
	// The status reply and the Code cross on the way.
	await vi.advanceTimersByTimeAsync(4999);
	vi.advanceTimersByTime(1);
	const { release } = server.hold();
	code.change(changed);
	const submitted = code.submit();
	const announced = vi.fn();
	session.subscribe(announced);
	await vi.waitFor(() =>
		expect(session.read().controlVersion).not.toBe(controlVersion),
	);
	expect(announced).toHaveBeenCalled();
	expect(session.read()).toMatchObject({
		draft: { source: changed, status: "pending" },
		document: { source: original },
	});
	release();
	expect((await submitted).status).toBe("committed");
	expect(session.read().draft).toBeUndefined();
});
it("keeps failed Code with its reason until it is corrected or discarded", async () => {
	const { session, code } = await openCode();
	code.change("bad");
	const result = await code.submit();
	if (result.status !== "rejected") throw Error(result.status);
	expect(session.read().draft).toEqual({
		source: "bad",
		baseRevision: 0,
		status: "invalid",
		diagnostic: result.message,
	});
	expect(session.read().document?.source).toBe(original);
	code.discard();
	expect(session.read().draft).toBeUndefined();
	expect(canEdit(session.read())).toBe(true);
});
it("marks typed Code as conflicting when a card edit lands underneath it", async () => {
	const { session, code, server } = await openCode();
	const { release } = server.hold();
	const write = session.commit(request(session, rename("orders")));
	code.change(changed);
	expect((await code.submit()).status).toBe("conflict");
	release();
	expect((await write).status).toBe("committed");
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "conflict",
	});
	expect((await code.submit()).status).toBe("conflict");
	code.discard();
	expect(session.read().draft).toBeUndefined();
	expect(server.sent("commit")).toHaveLength(1);
});
it("keeps the text of Code whose connection was lost", async () => {
	const { session, code, server } = await openCode();
	code.change(changed);
	server.disconnect();
	expect((await code.submit()).status).toBe("unknown");
	expect(session.read().connection).toBe("lost");
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "invalid",
	});
	code.change(later);
	expect(session.read().draft?.source).toBe(later);
	expect((await code.submit()).status).toBe("rejected");
	expect(server.sent("commit")).toHaveLength(1);
});
it("keeps typed Code but ends the run when closed", async () => {
	const { session, code, server } = await openCode();
	server.hold();
	code.change(changed);
	const submitted = code.submit();
	session.close();
	const closed = session.read();
	expect(closed.draft).toMatchObject({ source: changed, status: "editing" });
	expect((await submitted).status).toBe("unknown");
	expect(session.read()).toBe(closed);
	code.change(later);
	expect(session.read()).toBe(closed);
});
it("releases a project that could not open", async () => {
	vi.resetModules();
	const project = {
		readWorkflow: vi.fn(async () => {
			throw Error("Could not open the local project.");
		}),
		close: vi.fn(),
	};
	const { openEnsoSession } = await import("./enso-session");
	await expect(
		openEnsoSession({ label: "Enso", connect: () => project as never }),
	).rejects.toThrow("Could not open");
	expect(project.close).toHaveBeenCalledOnce();
});
it("releases a project at once when it is abandoned while opening", async () => {
	vi.resetModules();
	const abandoned = new AbortController();
	let fail = (_: Error) => {};
	const project = {
		readWorkflow: () =>
			new Promise((_, reject) => {
				fail = reject;
			}),
		close: vi.fn(() => fail(Error("Project closed."))),
	};
	const { openEnsoSession } = await import("./enso-session");
	const opening = openEnsoSession(
		{ label: "Enso", connect: () => project as never },
		abandoned.signal,
	);
	expect(project.close).not.toHaveBeenCalled();
	abandoned.abort();
	expect(project.close).toHaveBeenCalled();
	await expect(opening).rejects.toThrow("Project closed.");
});
it("never connects once it has been abandoned", async () => {
	vi.resetModules();
	const connect = vi.fn(() => {
		throw Error("Connected.");
	});
	const { openEnsoSession } = await import("./enso-session");
	await expect(
		openEnsoSession({ label: "Enso", connect }, AbortSignal.abort()),
	).rejects.toThrow(/abort/i);
	expect(connect).not.toHaveBeenCalled();
});
it("offers no session for a project that was abandoned as it opened", async () => {
	vi.resetModules();
	const abandoned = new AbortController();
	const project = {
		async readWorkflow() {
			abandoned.abort();
		},
		readGraph: vi.fn(),
		close: vi.fn(),
	};
	const { openEnsoSession } = await import("./enso-session");
	await expect(
		openEnsoSession(
			{ label: "Enso", connect: () => project as never },
			abandoned.signal,
		),
	).rejects.toThrow(/abort/i);
	expect(project.close).toHaveBeenCalled();
	expect(project.readGraph).not.toHaveBeenCalled();
});
it("releases a project that opened but cannot be shown", async () => {
	vi.resetModules();
	const project = {
		readWorkflow: async () => {},
		readGraph() {
			throw Error("Unreadable graph.");
		},
		close: vi.fn(),
	};
	const { openEnsoSession } = await import("./enso-session");
	await expect(
		openEnsoSession({ label: "Enso", connect: () => project as never }),
	).rejects.toThrow("Unreadable graph.");
	expect(project.close).toHaveBeenCalledOnce();
});
it("leaves an open project to its session when the signal ends later", async () => {
	const { session: first, server } = await open();
	first.close();
	const { providers } = await import("./projects");
	const { openEnsoSession } = await import("./enso-session");
	if (!providers.enso) throw Error("Missing local provider");
	const opening = new AbortController();
	const session = await openEnsoSession(providers.enso, opening.signal);
	const { length } = server.sent("close");
	opening.abort();
	expect(session.read().connection).toBe("open");
	expect(server.sent("close")).toHaveLength(length);
	session.close();
});
it("answers discovery with a conflict when closed while waiting for it", async () => {
	const { session } = await open();
	const { graphId, revision } = session.read().graph;
	const query = session.discover({
		graphId,
		revision,
		context: { kind: "source" },
	});
	session.close();
	expect(await query).toEqual({ kind: "conflict" });
});
it("never gives a second submission the outcome of an earlier one", async () => {
	const { session, code, server } = await openCode();
	code.change(changed);
	expect((await code.submit()).status).toBe("committed");
	const { length } = server.requests;
	code.change("x".repeat(65536));
	const [first, second] = await Promise.all([code.submit(), code.submit()]);
	expect(first.status).toBe("rejected");
	expect(second).toEqual({ status: "conflict", revision: 1 });
	expect(server.requests).toHaveLength(length);
	expect(session.read().history.position).toBe(1);
});
it("keeps outcomes apart when a subscriber submits newer text as soon as it can", async () => {
	const { session, code, server } = await openCode();
	const { release } = server.hold();
	code.change(changed);
	const first = code.submit();
	// Too large to send, so this submission settles before the first is read.
	const large = "x".repeat(65536);
	code.change(large);
	let second: ReturnType<typeof code.submit> | undefined;
	session.subscribe(() => {
		if (session.read().draft?.status === "editing") second ??= code.submit();
	});
	release();
	expect(await first).toMatchObject({ status: "committed", revision: 1 });
	expect((await second)?.status).toBe("rejected");
	expect(session.read().document?.source).toBe(changed);
	expect(session.read().draft?.source).toBe(large);
});
it("treats a server conflict in Code as final until the project is reopened", async () => {
	const { session, code, server } = await openCode();
	code.change(changed);
	server.conflict();
	await code.submit();
	code.discard();
	expect(session.read().draft).toMatchObject({
		status: "conflict",
		diagnostic: expect.stringMatching(/Reopen the project/),
	});
	expect(canEdit(session.read())).toBe(false);
	expect(session.read().connection).toBe("open");
});
it("announces a connection lost during a write once", async () => {
	const { session, server } = await open();
	server.disconnect();
	const seen: unknown[] = [];
	session.subscribe(() => {
		const { connection, pending } = session.read();
		seen.push([connection, pending?.kind]);
	});
	await session.commit(request(session, rename("orders")));
	expect(seen).toEqual([
		["open", "edit"],
		["lost", undefined],
	]);
});
it("does not ask for consent once the connection is lost", async () => {
	const { session, server, confirm } = await open({ editable: true });
	const { graphId, revision } = session.read().graph;
	server.disconnect();
	await session
		.discover({ graphId, revision, context: { kind: "source" } })
		.catch(() => {});
	expect(session.read().connection).toBe("lost");
	expect(session.consent?.authorize()).toBe(false);
	expect(confirm).not.toHaveBeenCalled();
});
it("announces nothing when Code is unchanged or a discard removes nothing", async () => {
	const { session, code, server } = await openCode();
	const seen = watch(session);
	const before = session.read();
	code.change(original);
	expect(session.read()).toBe(before);
	const { release } = server.hold();
	code.change(changed);
	const submitted = code.submit();
	const running = session.read();
	code.discard();
	code.change(changed);
	expect(session.read()).toBe(running);
	release();
	await submitted;
	expect(seen.map((s) => (s as unknown[])[1])).toEqual([
		"editing",
		"pending",
		undefined,
	]);
});
it("refuses stale discovery that it answers itself like any other", async () => {
	const target = { nodeId: "node-3", portId: "self" };
	for (const editable of [true, false]) {
		const { session, server } = await open({ editable });
		const { graphId, revision } = session.read().graph;
		for (const context of [
			{ kind: "insert", target },
			{ kind: "sources", target },
			{ kind: "actions", nodeId: "node-3" },
		] as const)
			for (const stale of [
				{ graphId, revision: revision + 1, context },
				{ graphId: "other", revision, context },
			])
				expect(await session.discover(stale)).toEqual({ kind: "conflict" });
		expect(server.sent("discover")).toEqual([]);
		session.close();
	}
});
