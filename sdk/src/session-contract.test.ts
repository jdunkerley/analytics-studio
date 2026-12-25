import { expect, it } from "vitest";
import {
	type ComponentDescriptor,
	type DiscoveryResult,
	type GraphCommand,
	type SessionCore,
	type SessionState,
	StructuredGraph,
	structuredSession,
} from "./index";
import { lenientBackend as lenient } from "./lenient-backend";
import {
	checkCreate,
	commitNamed,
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
/** A backend that can add cards, with another answer to what fits. */
const offering = (answer: DiscoveryResult): SessionCore => ({
	...structuredSession(StructuredGraph.create("offers")),
	discover: async () => answer,
});
const table: ComponentDescriptor = {
	key: "table",
	label: "Table",
	name: "table",
	category: "",
	aliases: [],
	result: "Table",
	arguments: [],
	defaults: [],
};
const needy: ComponentDescriptor = {
	...table,
	arguments: [{ label: "value", choices: [], literal: true }],
	defaults: [""],
};
const components = (...list: ComponentDescriptor[]): DiscoveryResult => ({
	kind: "components",
	components: list,
});
it("starts a call of a component that needs no value", async () => {
	const session = offering(components(needy, table));
	expect(await checkCreate({ session })).toBeUndefined();
});
it("says what it could not check if every component needs a value", async () => {
	const session = offering(components(needy));
	expect(await checkCreate({ session })).toMatch(
		/^Every component needs a value\. Supply `create`/,
	);
	const { graphId, revision } = session.read().graph;
	const command: GraphCommand = {
		kind: "create",
		operationId: "table",
		name: "table",
		values: [],
	};
	const create = () => ({
		graphId,
		baseRevision: revision,
		commands: [command],
	});
	expect(await checkCreate({ session, create })).toMatch(
		/^No call was started, because every component needs a value\./,
	);
});
it("fails if a backend that can add cards offers none", async () => {
	const check = (answer: DiscoveryResult) =>
		checkCreate({ session: offering(answer) });
	await expect(check(components())).rejects.toThrow(
		"This backend can add cards, but offers no component.",
	);
	await expect(
		check(components({ ...needy, unavailable: "Not now." })),
	).rejects.toThrow(
		"This backend can add cards, but every component is unavailable.",
	);
	await expect(
		check({ kind: "unavailable", message: "No catalogue." }),
	).rejects.toThrow(
		"This backend can add cards, but discovery answered unavailable.",
	);
	await expect(check({ kind: "conflict" })).rejects.toThrow(
		"This backend can add cards, but discovery answered conflict.",
	);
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
it("requires a move to name the card that it leaves its place to, too", async () => {
	// Only what the check reads: two cards, and a move that changes both.
	function moving(affected: readonly string[]) {
		let nodes = [
			{ id: "moved", at: 1 },
			{ id: "target", input: "other" },
		];
		const session = {
			read: () => ({ graph: { nodes } }),
			async commit() {
				nodes = [
					{ id: "moved", at: 2 },
					{ id: "target", input: "moved" },
				];
				return { status: "committed", revision: 1, affected };
			},
		} as unknown as SessionCore;
		return commitNamed(session, {
			graphId: "g",
			baseRevision: 0,
			commands: [
				{
					kind: "move",
					nodeId: "moved",
					target: { nodeId: "target", portId: "input" },
				},
			],
		});
	}
	await expect(moving(["moved", "target"])).resolves.toBeDefined();
	await expect(moving(["target"])).rejects.toThrow();
	await expect(moving(["moved"])).rejects.toThrow();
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
