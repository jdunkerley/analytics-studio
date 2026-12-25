import { expect, it } from "vitest";
import type { SessionState } from "./index";
import { lenientBackend as lenient } from "./lenient-backend";
import {
	editingContract,
	expectFailure,
	expectKept,
	readingContract,
} from "./session-contract";

readingContract("Lenient", () => lenient().session);
editingContract("Lenient", lenient);

it("treats absent and empty diagnostics alike after a refused write", () => {
	const state = lenient().session.read();
	const none = { ...state, diagnostics: undefined };
	const empty = { ...state, diagnostics: [] };
	expect(() => expectKept(empty, none)).not.toThrow();
	expect(() => expectKept(none, empty)).not.toThrow();
	const failed = [{ nodeId: "a", message: "Failed." }];
	expect(() => expectKept({ ...state, diagnostics: failed }, none)).toThrow();
});
it("accepts kept results that are listed in another order", async () => {
	const { session, hold } = lenient();
	const before = session.read();
	const { fail } = hold();
	session.source?.change("b = 2\na = 1\nc = 3");
	const landed = session.source?.submit();
	fail();
	await landed;
	expect(session.read().diagnostics?.map((d) => d.nodeId)).toEqual(["c"]);
	expect(() => expectFailure(session, before)).not.toThrow();
});
it("notices a backend that drops the results a failure does not affect", async () => {
	const { session, edit, hold } = lenient();
	const before = session.read();
	const { fail } = hold();
	const write = session.commit(edit());
	fail();
	await write;
	const after = session.read();
	const { graph, results } = after;
	if (!results) throw Error("Expected results.");
	const check = (state: SessionState) =>
		expectFailure({ ...session, read: () => state }, before);
	expect(() => check(after)).not.toThrow();
	const dropped = { ...results, outputs: [] };
	expect(() => check({ ...after, results: dropped })).toThrow();
	expect(() => check({ ...after, results: undefined })).toThrow();
	// Refreshed controls do not excuse it. They change a card but not its work.
	const nodes = graph.nodes.map((node) => ({ ...node, label: "Refreshed" }));
	expect(() =>
		check({ ...after, graph: { ...graph, nodes }, results: dropped }),
	).toThrow();
});
