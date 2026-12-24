// @vitest-environment node
import {
	createStudioSession,
	type GraphCommand,
	resultFor,
} from "@analytics-studio/sdk";
import { expect, it, onTestFinished, vi } from "vitest";
import { requestInProcess } from "./test/enso-double";

// Drives the adapter through the real client, the real server and a real Enso
// engine. It runs whenever ENSO_BIN and ENSO_IDE_ROOT are set, so `pnpm test`
// starts an engine too when they are exported.
//
// It enables editing and accepts consent itself, whatever STUDIO_ENSO_EDIT says.
// That is safe here because only the fixed expressions below run, on a disposable
// project. Studio opens no HTTP port, but the engine listens on loopback ports for
// its RPC and Ydoc connections. server/enso/edit.test.mjs does the same.
//
// The server runs inside Vitest with `window` and `fetch` replaced. If it fails
// while loading the Enso tooling (registerHooks in server/enso/graph.mjs, or the
// Yjs paths in session.mjs), suspect this arrangement before the adapter. The way
// out is to externalise server/enso and the IDE checkout in the Vitest config, or
// to run the server in its own process.
const engine = process.env.ENSO_BIN && process.env.ENSO_IDE_ROOT;

it.skipIf(!engine)(
	"edits a real Enso project through the session",
	{ timeout: 600_000 },
	async () => {
		vi.stubEnv("STUDIO_LOCAL", "1");
		vi.stubGlobal(
			"window",
			Object.assign(new EventTarget(), { confirm: () => true }),
		);
		// @ts-expect-error The server is plain JavaScript.
		const server = await import("../server/enso/project.mjs");
		const routes = server.routes(true);
		vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
			requestInProcess(routes, url, init),
		);
		// Closing allows the engine twelve seconds before its directory is removed.
		onTestFinished(async () => {
			try {
				await routes.close();
			} finally {
				vi.unstubAllGlobals();
				vi.unstubAllEnvs();
			}
		}, 60_000);
		const { providers } = await import("./projects");
		const { openEnsoSession } = await import("./enso-session");
		if (!providers.enso) throw Error("Missing local provider");
		const session = await openEnsoSession(providers.enso);
		onTestFinished(() => session.close());

		const node = (name: string) => {
			const found = session.read().graph.nodes.find((n) => n.name === name);
			if (!found) throw Error("Missing card " + name);
			return found;
		};
		const output = (name: string) => ({
			nodeId: node(name).id,
			portId: "result",
		});
		function value(name: string) {
			const { graph, results } = session.read();
			const preview = resultFor(graph, results, output(name));
			return preview?.kind === "table" ? preview.rowCount : preview?.value;
		}
		function expectResults() {
			const { graph, results } = session.read();
			expect(results?.outputs.map((o) => o.output.nodeId).sort()).toEqual(
				graph.nodes.map((n) => n.id).sort(),
			);
		}
		function send(command: GraphCommand) {
			const { graphId, revision } = session.read().graph;
			return session.commit({
				graphId,
				baseRevision: revision,
				commands: [command],
			});
		}
		async function commit(command: GraphCommand) {
			expect(await send(command)).toMatchObject({ status: "committed" });
			expectResults();
		}
		function find(method: string, from: string) {
			const { graphId, revision } = session.read().graph;
			const producer = output(from);
			// Suggestions can still be refreshing, which the UI retries too.
			return vi.waitFor(
				async () => {
					const found = await session.discover({
						graphId,
						revision,
						context: { kind: "append", producer },
					});
					if (found.kind !== "components") throw Error(JSON.stringify(found));
					const match = found.components.find((d) => d.name === method);
					if (!match) throw Error("No suggestion for " + method);
					return match;
				},
				{ timeout: 60_000, interval: 1000 },
			);
		}
		async function add(method: string, name: string, from: string, value = "") {
			const producer = output(from);
			const component = await find(method, from);
			await commit({
				kind: "create",
				name,
				producer,
				operationId: component.key,
				values: component.arguments.map((_, i) => (i ? "" : value)),
			});
		}
		expectResults();
		expect(value("trips")).toBe(4);

		// Create, configure and rewire from the engine's own suggestions.
		await add("take", "first", "trips", "2");
		await add("take", "second", "trips", "3");
		await add("row_count", "rows", "second");
		expect(value("rows")).toBe(3);
		// Argument metadata can arrive with a later status check.
		const parameters = await vi.waitFor(
			() => {
				const found = node("second").parameters;
				if (!found) throw Error("No arguments for take");
				return found;
			},
			{ timeout: 30_000, interval: 500 },
		);
		await commit({
			kind: "configure",
			nodeId: node("second").id,
			operationId: parameters.key,
			producer: output("trips"),
			values: parameters.arguments.map((_, i) => (i ? "" : "1")),
		});
		expect(value("rows")).toBe(1);
		await commit({
			kind: "setInput",
			target: { nodeId: node("rows").id, portId: "self" },
			binding: { kind: "connection", source: output("first") },
		});
		expect(value("rows")).toBe(2);
		expect((await session.undo()).status).toBe("committed");
		expect(value("rows")).toBe(1);
		expect((await session.redo()).status).toBe("committed");
		expect(value("rows")).toBe(2);

		// Neither kind of failure moves the revision, and each says what happened.
		for (const [expression, reason] of [
			["first.no_such_method", /could not evaluate/],
			["[1, 2]", /could not preview/],
		] as const) {
			const { revision } = session.read().graph;
			const result = await send({
				kind: "setExpression",
				nodeId: node("rows").id,
				expression,
			});
			expect(result).toEqual({
				status: "rejected",
				message: expect.stringMatching(reason),
			});
			expect(session.read().graph.revision).toBe(revision);
			expect(value("rows")).toBe(2);
		}

		// The engine lists its own choices for an argument.
		const zip = await find("zip", "first");
		const choices = await vi.waitFor(
			async () => {
				const { graphId, revision } = session.read().graph;
				const answer = await session.controls?.({
					graphId,
					revision,
					context: { kind: "append", producer: output("first") },
					controls: { key: zip.key, draftName: "zip", feeds: [] },
				});
				if (answer?.kind !== "controls") throw Error(JSON.stringify(answer));
				return answer.arguments;
			},
			{ timeout: 60_000, interval: 1000 },
		);
		expect(
			choices.find((a) => a.name === "keep_unmatched")?.editor,
		).toMatchObject({ kind: "single" });
		expect(session.read().controlVersion).toBeTruthy();

		// A call waits for its missing input, runs once it has one, and is one step.
		const studio = createStudioSession(session);
		const { position } = studio.read().history;
		const id = await studio.calls.start({
			...zip,
			id: zip.key,
			producer: node("first").id,
			component: zip,
			validate: () => undefined,
		});
		expect(studio.read().calls.drafts).toMatchObject([{ id }]);
		const right = zip.arguments.findIndex((a) => a.label === "right");
		const zipped = await studio.calls.change(id, right, "second");
		expect(studio.read().calls.drafts).toEqual([]);
		expect(node("zip").id).toBe(zipped);
		expect(studio.read().history.position).toBe(position + 1);
		expect((await studio.undo()).status).toBe("committed");
		expect(session.read().graph.nodes.map((n) => n.name)).not.toContain("zip");

		// Code always commits, because the server gives it new expression identities.
		const { source } = session;
		const { document, graph } = session.read();
		if (!source || !document) throw Error("Expected editable Code");
		source.change(document.source + "\n");
		expect(await source.submit()).toMatchObject({
			status: "committed",
			revision: graph.revision + 1,
		});
		expect(session.read().draft).toBeUndefined();
		expect(value("rows")).toBe(2);
	},
);
