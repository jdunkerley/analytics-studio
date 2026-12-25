import {
	createStudioSession,
	type GraphCommand,
	type SessionCore,
	sourceSession,
	WorkflowSession,
} from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import {
	editingContract,
	readingContract,
} from "@analytics-studio/sdk/session-contract";
import { expect, it, vi } from "vitest";
import { bikeEngine, bikeSnapshot } from "./test/bike-fixture";

const sample = evaluateBikeTrips(200).source;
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
readingContract(
	"Bike without a filter",
	() =>
		open(
			'stations = sample("Bike trips")\ntotal = sum(stations, column="Trips")',
		).session,
);
function editing(
	session: SessionCore,
	{ close, hold }: ReturnType<typeof open>,
) {
	let count = 0;
	return {
		session,
		failedEvaluation: "rejects" as const,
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
		code: () =>
			[
				sample.replace("minimum = 200", "minimum = 160"),
				sample.replace("minimum = 200", "minimum = 300"),
			] as const,
		abandonsCode: true,
		released: () => close.mock.calls.length,
	};
}
editingContract("Bike", () => {
	const opened = open();
	return editing(opened.session, opened);
});
editingContract("Studio over Bike", () => {
	const opened = open();
	const session = createStudioSession(opened.session);
	return {
		...editing(session, opened),
		cards: { session, change: () => session.calls.change("minimum", 0, "230") },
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
it("announces a revision once when an earlier engine subscriber edits again", async () => {
	const { engine } = bikeEngine();
	let nested = false;
	engine.subscribe(() => {
		if (nested || engine.read().status !== "applied") return;
		nested = true;
		engine.undo();
	});
	const session = sourceSession(engine);
	const revisions: number[] = [];
	session.subscribe(() => {
		if (!session.read().pending) revisions.push(session.read().graph.revision);
	});
	await session.commit(request(session, rename("limit")));
	expect(revisions).toEqual([2]);
});
it("opens only an applied document that supports graph editing", async () => {
	const { engine } = bikeEngine();
	await engine.edit("bad");
	expect(() => sourceSession(engine)).toThrow("Open an applied document");
	const plain = new WorkflowSession(bikeSnapshot(""), {
		evaluate: async (source) => bikeSnapshot(source),
		close() {},
	});
	expect(() => sourceSession(plain)).toThrow("Open an applied document");
	const { engine: silent } = bikeEngine();
	vi.spyOn(silent, "capabilities", "get").mockReturnValue(undefined);
	expect(() => sourceSession(silent)).toThrow("Open an applied document");
});
it("omits malformed results and keeps the document editable", async () => {
	const { engine } = bikeEngine();
	vi.spyOn(engine, "readResults").mockImplementation(() => {
		throw Error("Invalid result preview.");
	});
	const session = sourceSession(engine);
	expect(session.read().results).toBeUndefined();
	expect((await session.commit(request(session, rename("limit")))).status).toBe(
		"committed",
	);
});
it("does not claim to restore history once the engine has been closed", async () => {
	const { session, engine } = open();
	await session.commit(request(session, rename("limit")));
	engine.close();
	expect(await session.undo()).toEqual({ status: "conflict", revision: 1 });
	expect(session.read().graph.revision).toBe(1);
});
