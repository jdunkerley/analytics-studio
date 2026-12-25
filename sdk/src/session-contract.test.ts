import { expect, it } from "vitest";
import type { GraphCommand, SessionCore, SessionState } from "./index";
import { lenientBackend as lenient } from "./lenient-backend";
import {
	commitNamed,
	complete,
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
it("finds no component where every one needs a value, or none is offered", async () => {
	expect(await complete(lenient().session)).toBeUndefined();
});
/** The small backend, with other words for what an edit changed. */
function answering(affected: readonly string[]) {
	const { session } = lenient();
	const { graphId, revision } = session.read().graph;
	const set = (nodeId: string, expression: string): GraphCommand => ({
		kind: "setExpression",
		nodeId,
		expression,
	});
	return commitNamed(
		{
			...session,
			// It takes the first command alone, so the second one changes nothing.
			async commit(edit) {
				const result = await session.commit(edit);
				return result.status === "committed" ? { ...result, affected } : result;
			},
		} satisfies SessionCore,
		{
			graphId,
			baseRevision: revision,
			commands: [set("a", "5"), set("b", "2")],
		},
	);
}
it("requires an edit to name what it changed, but not a card that stays as it was", async () => {
	await expect(answering(["a"])).resolves.toMatchObject({ created: [] });
	await expect(answering(["b", "a"])).resolves.toBeDefined();
	await expect(answering([])).rejects.toThrow();
	await expect(answering(["b"])).rejects.toThrow();
	await expect(answering(["a", "absent"])).rejects.toThrow();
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
