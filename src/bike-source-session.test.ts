import {
	type GraphCommand,
	type SessionCore,
	sourceSession,
} from "@analytics-studio/sdk";
import {
	editingContract,
	readingContract,
} from "@analytics-studio/sdk/session-contract";
import { expect, it } from "vitest";
import { bikeEngine } from "./test/bike-fixture";

function request(session: SessionCore, ...commands: GraphCommand[]) {
	const { graphId, revision } = session.read().graph;
	return { graphId, baseRevision: revision, commands };
}
function open(source?: string) {
	const { engine, evaluate, close, hold } = bikeEngine(source);
	return { session: sourceSession(engine), engine, evaluate, close, hold };
}
const rename = (name: string): GraphCommand => ({
	kind: "rename",
	nodeId: "minimum",
	name,
});

readingContract("Bike", () => open().session);
editingContract("Bike", () => {
	const { session, close, hold } = open();
	let count = 0;
	return {
		session,
		edit: () => request(session, rename("limit" + ++count)),
		batch: () =>
			request(session, rename("limit"), {
				kind: "setValue",
				nodeId: "minimum",
				value: "160",
			}),
		refused: () =>
			request(session, { kind: "rename", nodeId: "absent", name: "x" }),
		hold,
		released: () => close.mock.calls.length,
	};
});

it("shows the applied document with its results and capabilities", () => {
	const { session, engine } = open();
	const state = session.read();
	expect(state.document).toBe(engine.read().snapshot);
	expect(state.graph).toBe(engine.readGraph());
	expect(state.results?.outputs).toHaveLength(4);
	expect(state.capabilities.code).toBe("draft");
	expect(state.logs).toEqual(engine.read().logs);
	expect(session.consent).toBeUndefined();
});
it("names the card being written", async () => {
	const { session, hold } = open();
	const { release } = hold();
	const write = session.commit(request(session, rename("limit")));
	expect(session.read().pending).toEqual({ kind: "edit", nodeId: "minimum" });
	release();
	await write;
});
it("reports the restored revision after a failed evaluation, with its log", async () => {
	const { session, hold } = open();
	const { fail } = hold();
	const write = session.commit(request(session, rename("limit")));
	fail();
	expect(await write).toEqual({
		status: "rejected",
		message: "Query failed.",
		restored: 1,
	});
	expect(session.read().graph.revision).toBe(1);
	expect(session.read().logs).toEqual(["Revision 1 failed · Query failed."]);
});
it.each(["discard", "edit"] as const)(
	"conflicts instead of restoring when the engine sees a later %s",
	async (action) => {
		const { session, engine, hold } = open();
		const { fail } = hold();
		const write = session.commit(request(session, rename("limit")));
		if (action === "discard") engine.discard();
		else void engine.edit("minimum = 5");
		fail();
		const result = await write;
		expect(result.status).toBe("conflict");
		expect(result).not.toHaveProperty("restored");
	},
);
it("follows edits made directly on the engine while both are in use", async () => {
	const { session, engine } = open();
	await engine.commitGraphEdit(request(session, rename("limit")));
	expect(session.read().graph).toBe(engine.readGraph());
	engine.undo();
	expect(session.read().graph).toBe(engine.readGraph());
	expect(session.read().history.canRedo).toBe(true);
});
