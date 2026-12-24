// @vitest-environment node
import type { GraphCommand, SessionCore } from "@analytics-studio/sdk";
import { expect, it, onTestFinished, vi } from "vitest";
import { requestInProcess } from "./test/enso-double";

// Drives the adapter through the real server and a real Enso engine. It has
// never run: no engine was available when it was written. Treat a first failure
// as a question about this test as much as about the adapter.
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
		onTestFinished(async () => {
			await routes.close();
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		});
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
		async function commit(command: GraphCommand) {
			const { graphId, revision } = session.read().graph;
			const result = await session.commit({
				graphId,
				baseRevision: revision,
				commands: [command],
			});
			expect(result).toMatchObject({ status: "committed" });
			expectResults(session);
		}
		async function add(method: string, name: string, from: string, value = "") {
			const { graphId, revision } = session.read().graph;
			const producer = output(from);
			const found = await session.discover({
				graphId,
				revision,
				context: { kind: "append", producer },
			});
			if (found.kind !== "components") throw Error(JSON.stringify(found));
			const component = found.components.find((d) => d.name === method);
			if (!component) throw Error("No suggestion for " + method);
			await commit({
				kind: "create",
				name,
				producer,
				operationId: component.key,
				values: component.arguments.map((_, i) => (i ? "" : value)),
			});
		}
		expectResults(session);

		// Create, configure and rewire from the engine's own suggestions.
		await add("take", "first", "trips", "2");
		await add("take", "second", "trips", "3");
		await add("row_count", "rows", "second");
		const { parameters } = node("second");
		if (!parameters) throw Error("No arguments for take");
		await commit({
			kind: "configure",
			nodeId: node("second").id,
			operationId: parameters.key,
			producer: output("trips"),
			values: parameters.arguments.map((_, i) => (i ? "" : "1")),
		});
		await commit({
			kind: "setInput",
			target: { nodeId: node("rows").id, portId: "self" },
			binding: { kind: "connection", source: output("first") },
		});
		expect((await session.undo()).status).toBe("committed");
		expect((await session.redo()).status).toBe("committed");

		// A failed edit keeps the revision and says why.
		const before = session.read();
		const failed = await session.commit({
			graphId: before.graph.graphId,
			baseRevision: before.graph.revision,
			commands: [
				{
					kind: "setExpression",
					nodeId: node("rows").id,
					expression: "first.no_such_method",
				},
			],
		});
		expect(failed).toMatchObject({ status: "rejected" });
		expect(session.read().graph.revision).toBe(before.graph.revision);
		expectResults(session);

		// Record which answer Enso gives to a change of whitespace alone.
		const { source } = session;
		if (!source || !before.document) throw Error("Expected editable Code");
		source.change(before.document.source + "\n");
		const { status } = await source.submit();
		console.info("Whitespace-only Code was answered with", status);
		expect(["committed", "unchanged"]).toContain(status);
		expect(session.read().draft).toBeUndefined();
	},
);
function expectResults(session: SessionCore) {
	const { graph, results } = session.read();
	expect(results?.outputs.map((o) => o.output.nodeId).sort()).toEqual(
		graph.nodes.map((n) => n.id).sort(),
	);
}
