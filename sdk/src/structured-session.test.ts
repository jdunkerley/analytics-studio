import { expect, it } from "vitest";
import {
	type GraphCommand,
	type SessionCore,
	StructuredGraph,
	structuredSession,
} from "./index";
import { editingContract, readingContract } from "./session-contract";

const open = () => structuredSession(StructuredGraph.create("contract"));
readingContract("Structured", open);

function request(session: SessionCore, ...commands: GraphCommand[]) {
	const { graphId, revision } = session.read().graph;
	return { graphId, baseRevision: revision, commands };
}
function editing() {
	const session = open();
	let count = 0;
	return {
		session,
		edit: () =>
			request(session, {
				kind: "create",
				operationId: "table",
				name: "table" + ++count,
				values: [],
			}),
		refused: () =>
			request(session, { kind: "rename", nodeId: "absent", name: "x" }),
	};
}
editingContract("Structured", editing);

it("publishes a commit before returning, so a local edit never shows as pending", async () => {
	const { session, edit } = editing();
	const pending: unknown[] = [];
	session.subscribe(() => {
		pending.push(session.read().pending);
	});
	const result = session.commit(edit());
	expect(pending).toEqual([undefined]);
	expect(session.read().graph.nodes).toHaveLength(1);
	await result;
	expect(pending).toHaveLength(1);
});

it("describes what a Structured graph can do, without Code, results or consent", () => {
	const session = open();
	expect(session.read().capabilities).toEqual({
		code: "none",
		execution: false,
		history: true,
		createSource: true,
		append: true,
		configure: true,
		rename: true,
		connect: true,
		insert: true,
		bypass: true,
		move: true,
		delete: true,
	});
	expect(session.read().document).toBeUndefined();
	expect(session.read().results).toBeUndefined();
	expect(session.source).toBeUndefined();
	expect(session.consent).toBeUndefined();
});
it("discovers components through the graph's own catalogue", async () => {
	const session = open();
	const { graphId, revision } = session.read().graph;
	const result = await session.discover({
		graphId,
		revision,
		context: { kind: "source" },
	});
	if (result.kind !== "components") throw Error(result.kind);
	expect(result.components.map((c) => c.key)).toEqual(["table", "number"]);
});
