import type { GraphCommand } from "@analytics-studio/sdk";
import { expect, it, onTestFinished } from "vitest";
import { ensoDouble } from "./test/enso-double";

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
