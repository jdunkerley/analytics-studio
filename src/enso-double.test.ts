import type {
	ComponentDescriptor,
	GraphCommand,
	GraphNode,
	Step,
} from "@analytics-studio/sdk";
import { expect, it, onTestFinished } from "vitest";
import { ensoDouble, tripsSource } from "./test/enso-double";

const token = "00000000-0000-4000-8000-000000000001";
async function open(options?: Parameters<typeof ensoDouble>[0]) {
	const server = ensoDouble(options);
	onTestFinished(() => server.stop());
	async function send(method: string, body: unknown = {}, owner = token) {
		const response = await server.fetch("/api/studio/" + method, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Studio-Session": owner,
			},
			body: JSON.stringify(body),
		});
		return { http: response.status, ...(await response.json()) };
	}
	const { graph } = await send("open");
	const commit = (...commands: unknown[]) =>
		send("commit", { graphId: graph.graphId, baseRevision: 0, commands });
	return { server, send, graph, commit };
}
const rename = { kind: "rename", nodeId: "node-1", name: "orders" };

it("accepts exactly one command per commit, like the server", async () => {
	const { commit } = await open();
	expect(await commit(rename, rename)).toMatchObject({ status: "rejected" });
	expect(await commit()).toMatchObject({ status: "rejected" });
	expect(await commit(rename)).toMatchObject({
		status: "committed",
		revision: 1,
	});
});
it.each<GraphCommand>([
	{ kind: "setValue", nodeId: "node-1", value: 1 },
	{ kind: "delete", nodeIds: ["node-1"] },
	{ kind: "bypass", nodeIds: ["node-1"] },
	{
		kind: "move",
		nodeId: "node-1",
		target: { nodeId: "node-3", portId: "self" },
	},
	{
		kind: "insert",
		target: { nodeId: "node-3", portId: "self" },
		operationId: "x",
		values: [],
	},
])(
	"refuses the $kind command that Enso does not implement",
	async (command) => {
		const { commit } = await open();
		expect(await commit(command)).toMatchObject({ status: "rejected" });
	},
);
it("refuses free edits in the restricted preview", async () => {
	const { commit, graph } = await open({ editable: false });
	expect(graph.capabilities).toEqual({
		source: true,
		execution: true,
		history: true,
	});
	expect(await commit(rename)).toMatchObject({ status: "rejected" });
	expect(await commit({ kind: "setSource", source: "a = 1" })).toMatchObject({
		status: "rejected",
	});
});
it("enforces the request limit, one owner and the known fields", async () => {
	const { send, commit } = await open();
	const large = { kind: "setSource", source: "x".repeat(65536) };
	expect((await commit(large)).http).toBe(413);
	const other = "00000000-0000-4000-8000-000000000002";
	expect((await send("read", {}, other)).http).toBe(409);
	expect((await send("status", { extra: 1 })).http).toBe(400);
	expect((await send("discover", { context: { kind: "insert" } })).http).toBe(
		400,
	);
});
it("keeps the revision when evaluation fails and refuses a second edit meanwhile", async () => {
	const { server, send, commit } = await open();
	const { fail } = server.hold();
	const failed = commit(rename);
	expect(await commit(rename)).toEqual({
		http: 200,
		status: "rejected",
		message: "An edit is in progress.",
	});
	fail();
	expect((await failed).message).toMatch(/previous source was restored/);
	expect((await send("read")).graph.revision).toBe(0);
});
it("moves a receiver to another table and refuses to feed a step from itself", async () => {
	const { send, commit, graph } = await open();
	const target = { nodeId: "node-3", portId: "self" };
	const connect = (nodeId: string) => ({
		kind: "setInput",
		target,
		binding: { kind: "connection", source: { nodeId, portId: "result" } },
	});
	expect(await commit(connect("node-3"))).toMatchObject({ status: "rejected" });
	expect(await commit(connect("node-2"))).toMatchObject({
		status: "committed",
	});
	expect((await send("read")).snapshot.source).toContain(
		"count = rides.row_count",
	);
	expect(graph.nodes).toHaveLength(3);
});

/** Open the sample that the local server creates, and edit it as the picker would. */
async function openTrips() {
	const opened = await open({ source: tripsSource });
	const { send } = opened;
	const read = () => send("read");
	async function choose(from: string | undefined, method: string) {
		const { graph } = await read();
		const producer = from && {
			nodeId: graph.nodes.find((n: GraphNode) => n.name === from)?.id,
			portId: "result",
		};
		const found = await send("discover", {
			graphId: graph.graphId,
			revision: graph.revision,
			context: producer ? { kind: "append", producer } : { kind: "source" },
		});
		const component = found.components.find(
			(c: ComponentDescriptor) => c.label === method,
		);
		return { graph, producer, found, component };
	}
	async function add(
		name: string,
		from: string | undefined,
		method: string,
		values: string[],
	) {
		const { graph, producer, component } = await choose(from, method);
		return send("commit", {
			graphId: graph.graphId,
			baseRevision: graph.revision,
			commands: [
				{
					kind: "create",
					name,
					producer: producer || undefined,
					operationId: component.key,
					values,
				},
			],
		});
	}
	const step = async (name: string): Promise<Step> =>
		(await read()).snapshot.steps.find((s: Step) => s.name === name);
	return { ...opened, read, choose, add, step };
}
it("offers methods with required and optional arguments from their output type", async () => {
	const { choose } = await openTrips();
	const { found, component } = await choose("trips", "zip");
	expect(
		component.arguments.map((a: { label: string; optional: boolean }) => [
			a.label,
			a.optional,
		]),
	).toEqual([
		["right", false],
		["keep_unmatched", true],
		["right_prefix", true],
		["on_problems", true],
	]);
	expect(found.components.map((c: ComponentDescriptor) => c.label)).toEqual([
		"take",
		"drop",
		"row_count",
		"zip",
		"set",
	]);
	expect((await choose("count", "take")).found.components).toEqual([]);
	expect((await choose(undefined, "Table.new")).component).toBeDefined();
});
it("evaluates added steps and keeps the layout of the module", async () => {
	const { add, step, read } = await openTrips();
	expect((await step("trips")).result).toMatchObject({ rowCount: 4 });
	expect((await step("count")).result).toEqual({ kind: "scalar", value: 4 });
	expect(await add("first", "trips", "take", ["2"])).toMatchObject({
		status: "committed",
		affected: [(await step("first")).id],
	});
	expect((await step("first")).result).toMatchObject({ rowCount: 2 });
	await add("both", "trips", "zip", ["first", "", '"Other "']);
	expect((await step("both")).result).toMatchObject({
		rowCount: 4,
		columns: [
			{ label: "Trips" },
			{ label: "Station" },
			{ label: "Other Trips" },
			{ label: "Other Station" },
		],
	});
	expect((await read()).snapshot.source).toBe(
		tripsSource.replace(
			"    count + 0",
			'    first = trips.take 2\n    both = trips.zip right=first right_prefix="Other "\n    count + 0',
		),
	);
});
it("changes arguments, swaps inputs and follows a rename into the module's result", async () => {
	const { add, step, read, send } = await openTrips();
	await add("first", "trips", "take", ["2"]);
	await add("both", "trips", "zip", ["first", ""]);
	async function commit(command: unknown) {
		const { graph } = await read();
		const { graphId, revision: baseRevision } = graph;
		return send("commit", { graphId, baseRevision, commands: [command] });
	}
	const { graph } = await read();
	const node = (name: string): GraphNode =>
		graph.nodes.find((n: GraphNode) => n.name === name);
	expect(node("first").parameters?.defaults).toEqual(["2"]);
	await commit({
		kind: "configure",
		nodeId: node("first").id,
		operationId: node("first").parameters?.key,
		producer: { nodeId: node("trips").id, portId: "result" },
		values: ["3"],
	});
	expect((await step("first")).result).toMatchObject({ rowCount: 3 });
	const nodeId = node("both").id;
	expect(
		await commit({
			kind: "swapInputs",
			first: { nodeId, portId: "self" },
			second: { nodeId, portId: "right" },
		}),
	).toMatchObject({ status: "committed" });
	expect((await step("both")).expression).toBe("first.zip right=trips");
	await commit({ kind: "rename", nodeId: node("count").id, name: "size" });
	expect((await read()).snapshot.source).toContain("    size + 0\n");
});
it("refuses what the engine could not evaluate or read as a module", async () => {
	const { read, send, step } = await openTrips();
	const commit = async (command: unknown) => {
		const { graph } = await read();
		const { graphId, revision: baseRevision } = graph;
		return send("commit", { graphId, baseRevision, commands: [command] });
	};
	expect(
		await commit({
			kind: "setExpression",
			nodeId: (await step("count")).id,
			expression: "trips.no_such_method",
		}),
	).toMatchObject({
		status: "rejected",
		message: expect.stringMatching(/previous source was restored/),
	});
	expect(await commit({ kind: "setSource", source: "main =" })).toMatchObject({
		status: "rejected",
		message: expect.stringMatching(/main block/),
	});
	expect((await read()).snapshot.source).toBe(tripsSource);
});
it("reads a module whose result is followed by a comment", async () => {
	const { commit, step, read } = await openTrips();
	const source = tripsSource + "    # note\n";
	expect(await commit({ kind: "setSource", source })).toMatchObject({
		status: "committed",
	});
	expect((await read()).snapshot.source).toBe(source);
	expect((await step("count")).result).toEqual({ kind: "scalar", value: 4 });
});
it("evaluates every row, although a card shows only the first hundred", async () => {
	const { commit, add, step } = await openTrips();
	const numbers = Array.from({ length: 101 }, (_, i) => i);
	await commit({
		kind: "setExpression",
		nodeId: (await step("trips")).id,
		expression: "Table.new " + JSON.stringify([["Row", numbers]]),
	});
	expect((await step("count")).result).toEqual({ kind: "scalar", value: 101 });
	await add("last", "trips", "drop", ["100"]);
	expect((await step("last")).result).toMatchObject({
		rowCount: 1,
		rows: [{ cells: [100] }],
	});
});
it("answers a query for live choices with none, and stops when the client leaves", async () => {
	const { server, choose, send } = await openTrips();
	const { graph, producer, component } = await choose("trips", "take");
	const query = {
		graphId: graph.graphId,
		revision: graph.revision,
		context: { kind: "append", producer },
		controls: { key: component.key, feeds: [] },
	};
	expect(await send("discover", query)).toEqual({
		http: 200,
		kind: "controls",
		arguments: [],
	});
	const leaving = new AbortController();
	const reply = server.fetch("/api/studio/discover", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-Studio-Session": token,
		},
		body: JSON.stringify(query),
		signal: leaving.signal,
	});
	leaving.abort();
	await expect(reply).rejects.toThrow(/abort/i);
	expect((await send("read")).http).toBe(200);
});
it("opens each project again with the Code that it saved, like the server", async () => {
	const server = ensoDouble();
	onTestFinished(() => server.stop());
	const key = (n: number) => `00000000-0000-4000-9000-00000000000${n}`;
	// Each opening has an owner of its own.
	let owner = 0;
	async function send(method: string, project: string, body: unknown = {}) {
		if (method === "open") owner++;
		const response = await server.fetch("/api/studio/" + method, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Studio-Session": key(owner),
				"X-Studio-Project": project,
			},
			body: JSON.stringify(body),
		});
		return response.json();
	}
	const { graph } = await send("open", key(1));
	const { graphId } = graph;
	await send("commit", key(1), {
		graphId,
		baseRevision: 0,
		commands: [rename],
	});
	await send("close", key(1));
	const other = await send("open", key(2));
	expect(other.snapshot.source).toMatch(/^trips = /);
	await send("close", key(2));
	const again = await send("open", key(1));
	expect(again.snapshot.source).toMatch(/^orders = /);
	expect(again).toMatchObject({ canUndo: false, graph: { revision: 0 } });
});
