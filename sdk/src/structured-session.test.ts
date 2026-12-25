import { afterAll, expect, it } from "vitest";
import {
	type GraphCommand,
	type SessionCore,
	StructuredGraph,
	structuredSession,
} from "./index";
import { editingContract, readingContract } from "./session-contract";

const open = () => structuredSession(StructuredGraph.create("contract"));
readingContract("Structured", open);
/** A filter on a table, in a document that has used up one of its counters. */
const limited = (counters: { next?: number; revision?: number }) =>
	structuredSession(
		StructuredGraph.open(
			JSON.stringify({
				format: "structured-1",
				graphId: "limited",
				revision: 0,
				next: 3,
				items: [
					{ id: "n1", name: "table", operation: "table", values: [] },
					{ id: "n2", name: "filter", operation: "filter", values: ["n1", 5] },
				],
				...counters,
			}),
		),
	);
const limit = Number.MAX_SAFE_INTEGER;
const insertable = (session: SessionCore) =>
	session
		.read()
		.graph.nodes.flatMap((n) => n.inputs.filter((p) => p.insertable));
for (const [name, counters] of [
	["node ID", { next: limit }],
	["revision", { revision: limit }],
] as const) {
	readingContract(`Structured at its ${name} limit`, () => limited(counters));
	it(`offers no place for a step at its ${name} limit`, () => {
		expect(insertable(limited({}))).toHaveLength(1);
		expect(insertable(limited(counters))).toEqual([]);
	});
}
it("stops offering a place for a step with the edit that reaches a limit", async () => {
	for (const counters of [{ next: limit - 1 }, { revision: limit - 1 }]) {
		const session = limited(counters);
		expect(insertable(session)).toHaveLength(1);
		const added = await session.commit(request(session, table("last")));
		expect(added.status).toBe("committed");
		expect(insertable(session)).toEqual([]);
	}
});

function request(session: SessionCore, ...commands: GraphCommand[]) {
	const { graphId, revision } = session.read().graph;
	return { graphId, baseRevision: revision, commands };
}
const table = (name: string): GraphCommand => ({
	kind: "create",
	operationId: "table",
	name,
	values: [],
});
function editing() {
	const session = open();
	let count = 0;
	return {
		session,
		failedEvaluation: "rejects" as const,
		edit: () =>
			request(session, {
				kind: "create",
				operationId: "table",
				name: "table" + ++count,
				values: [],
			}),
		batch: () =>
			request(
				session,
				{ kind: "create", operationId: "table", name: "left", values: [] },
				{ kind: "create", operationId: "number", name: "limit", values: ["1"] },
			),
		refused: () =>
			request(session, { kind: "rename", nodeId: "absent", name: "x" }),
	};
}
const opened: SessionCore[] = [];
editingContract("Structured", () => {
	const fixture = editing();
	opened.push(fixture.session);
	return fixture;
});
afterAll(() => {
	const states = opened.map((session) => session.read().connection);
	expect(states.length).toBeGreaterThan(0);
	expect(states.filter((connection) => connection !== "closed")).toEqual([]);
});

it("follows edits and history made directly on the graph", async () => {
	const graph = StructuredGraph.create("shared");
	const session = structuredSession(graph);
	const edit = request(session, {
		kind: "create",
		operationId: "table",
		name: "table",
		values: [],
	});
	let notified = 0;
	session.subscribe(() => {
		notified++;
	});
	await graph.commitGraphEdit(edit);
	expect(notified).toBe(1);
	expect(session.read().graph).toBe(graph.readGraph());
	graph.undo();
	expect(notified).toBe(2);
	expect(session.read().graph).toBe(graph.readGraph());
	expect(session.read().history.canRedo).toBe(true);
});
it("announces every revision in order when an earlier graph subscriber edits again", async () => {
	const graph = StructuredGraph.create("shared");
	let nested = false;
	graph.subscribe(() => {
		if (nested) return;
		nested = true;
		// The session has not seen this revision yet, so read it from the graph.
		const { graphId, revision } = graph.readGraph();
		void graph.commitGraphEdit({
			graphId,
			baseRevision: revision,
			commands: [table("second")],
		});
	});
	const session = structuredSession(graph);
	const revisions: number[] = [];
	session.subscribe(() => {
		revisions.push(session.read().graph.revision);
	});
	const { revision } = graph.readGraph();
	await graph.commitGraphEdit(request(session, table("first")));
	expect(graph.readGraph().revision).toBe(revision + 2);
	expect(revisions).toEqual([revision + 1, revision + 2]);
});
it("stays silent about the revision that was being announced when it opened", async () => {
	const graph = StructuredGraph.create("shared");
	const first = request(structuredSession(graph), table("first"));
	let session: SessionCore | undefined;
	let notified = 0;
	graph.subscribe(() => {
		session ??= structuredSession(graph);
		session.subscribe(() => {
			notified++;
		});
	});
	await graph.commitGraphEdit(first);
	expect(session?.read().graph).toBe(graph.readGraph());
	expect(notified).toBe(0);
});
it("stops following the graph once closed", async () => {
	const graph = StructuredGraph.create("shared");
	const session = structuredSession(graph);
	const edit = request(session, {
		kind: "create",
		operationId: "table",
		name: "table",
		values: [],
	});
	session.close();
	let notified = 0;
	session.subscribe(() => {
		notified++;
	});
	const closed = session.read();
	await graph.commitGraphEdit(edit);
	expect(session.read()).toBe(closed);
	expect(notified).toBe(0);
});
it("reports a commit by its own revision when a subscriber edits during it", async () => {
	const { session, edit } = editing();
	const { revision } = session.read().graph;
	let nested: Promise<unknown> | undefined;
	let nesting = false;
	session.subscribe(() => {
		// A local commit publishes again before it returns its promise.
		if (nesting) return;
		nesting = true;
		nested = session.commit(edit());
	});
	expect(await session.commit(edit())).toMatchObject({
		status: "committed",
		revision: revision + 1,
	});
	await nested;
	expect(session.read().graph.revision).toBe(revision + 2);
});
it("keeps one immutable empty log", async () => {
	const { session, edit } = editing();
	const { logs } = session.read();
	expect(Object.isFrozen(logs)).toBe(true);
	await session.commit(edit());
	expect(session.read().logs).toBe(logs);
});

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
