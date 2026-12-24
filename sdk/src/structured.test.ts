import { expect, it, vi } from "vitest";
import {
	argumentChoices,
	feedPort,
	type GraphCommand,
	graphEdges,
	type PortRef,
	refreshFeed,
	StructuredGraph,
} from "./index";
import * as snapshots from "./session";

const port = (nodeId: string, portId = "result"): PortRef => ({
	nodeId,
	portId,
});
const create = (
	operationId: string,
	name: string,
	producer?: string,
): GraphCommand => ({
	kind: "create",
	operationId,
	name,
	producer: producer ? port(producer) : undefined,
	values: operationId === "number" || operationId === "filter" ? ["12"] : [],
});
const connect = (target: PortRef, producer?: string): GraphCommand => ({
	kind: "setInput",
	target,
	binding: producer
		? { kind: "connection", source: port(producer) }
		: { kind: "unbound" },
});
function request(session: StructuredGraph, ...commands: GraphCommand[]) {
	const { graphId, revision } = session.readGraph();
	return { graphId, baseRevision: revision, commands };
}
async function commit(session: StructuredGraph, ...commands: GraphCommand[]) {
	const edit = request(session, ...commands);
	expect(await session.commitGraphEdit(edit)).toMatchObject({
		status: "committed",
	});
}
async function example() {
	const session = StructuredGraph.create("demo");
	await commit(
		session,
		create("table", "orders"),
		create("table", "rates"),
		create("number", "limit"),
		create("filter", "clean", "n1"),
		create("join", "report", "n4"),
		connect(port("n5", "right"), "n2"),
		connect(port("n4", "minimum"), "n3"),
	);
	return session;
}
it("chooses the earliest declaration among all currently ready nodes", async () => {
	const session = StructuredGraph.create("interleaved");
	await commit(
		session,
		create("table", "orders"),
		create("filter", "clean", "n1"),
		create("table", "rates"),
		create("table", "extra"),
	);
	const order = () => session.readGraph().nodes.map((node) => node.id);
	expect(order()).toEqual(["n1", "n2", "n3", "n4"]);
	await commit(session, connect(port("n2", "table"), "n3"));
	expect(order()).toEqual(["n1", "n3", "n2", "n4"]);
	expect(StructuredGraph.open(session.save()).readGraph()).toEqual(
		session.readGraph(),
	);
	session.undo();
	expect(order()).toEqual(["n1", "n2", "n3", "n4"]);
});
it("saves a revision without Code or evaluation and preserves identity across reload and history", async () => {
	const session = await example();
	const first = session.readGraph();
	expect(Object.isFrozen(first.nodes[0])).toBe(true);
	expect(first.capabilities).toEqual({
		source: false,
		execution: false,
		history: true,
	});
	expect(graphEdges(first)).toHaveLength(4);
	const edit = request(
		session,
		{ kind: "rename", nodeId: "n1", name: "sales" },
		{ kind: "setValue", nodeId: "n3", value: 7 },
	);
	const preview = session.previewGraphEdit(edit);
	expect(preview).toMatchObject({ status: "ready", affected: ["n1", "n3"] });
	expect(session.readGraph()).toBe(first);
	await session.commitGraphEdit(edit);
	const saved = session.save();
	const reopened = StructuredGraph.open(saved);
	expect(reopened.readGraph()).toEqual(session.readGraph());
	expect(reopened.canUndo).toBe(false);
	expect(reopened.previewGraphEdit(edit).status).toBe("conflict");
	session.undo();
	expect(session.readGraph().nodes).toEqual(first.nodes);
	expect(session.readGraph().revision).toBe(3);
	session.redo();
	expect(session.readGraph().nodes).toEqual(reopened.readGraph().nodes);
	await commit(reopened, create("table", "extra"));
	expect(reopened.readGraph().nodes.map((n) => n.id)).toContain("n6");
	reopened.undo();
	await commit(reopened, create("table", "another"));
	expect(reopened.readGraph().nodes.map((n) => n.id)).toContain("n7");
	expect(reopened.canRedo).toBe(false);
});
it("discovers and commits the same target, swaps table inputs, clears and deletes atomically", async () => {
	const session = await example();
	const { graphId, revision } = session.readGraph();
	const result = session.discover({
		graphId,
		revision,
		context: { kind: "targets", producer: port("n1") },
	});
	if (result.kind !== "targets") throw Error(result.kind);
	const choice = result.choices.find((c) => c.target.portId === "right");
	if (!choice) throw Error("No join target");
	// Its commands have no source text to show, so the input is described by its name.
	expect(choice.preview).toMatchObject({
		status: "ready",
		description: choice.name,
	});
	await commit(session, choice.command);
	await commit(session, {
		kind: "swapInputs",
		first: port("n5", "table"),
		second: port("n5", "right"),
	});
	expect(graphEdges(session.readGraph())).toContainEqual({
		source: port("n4"),
		target: port("n5", "right"),
	});
	await commit(
		session,
		{ kind: "delete", nodeIds: ["n4"] },
		connect(port("n5", "right")),
	);
	expect(graphEdges(session.readGraph())).toEqual([
		{ source: port("n1"), target: port("n5", "table") },
	]);
});
it("moves a filter between edges and bypasses it across all consumers", async () => {
	const session = await example();
	await commit(session, create("filter", "extra", "n4"));
	await commit(session, {
		kind: "move",
		nodeId: "n4",
		target: port("n5", "right"),
	});
	const edges = graphEdges(session.readGraph());
	for (const [from, to, input] of [
		["n1", "n5", "table"],
		["n1", "n6", "table"],
		["n4", "n5", "right"],
		["n2", "n4", "table"],
	] as const)
		expect(edges).toContainEqual({
			source: port(from),
			target: port(to, input),
		});
	session.undo();
	await commit(session, { kind: "bypass", nodeIds: ["n4"] });
	expect(
		graphEdges(session.readGraph()).filter((e) => e.source.nodeId === "n1"),
	).toHaveLength(2);
	await commit(session, {
		kind: "insert",
		operationId: "filter",
		target: port("n5", "table"),
		values: ["2"],
	});
	const ids = session.readGraph().nodes.map((n) => n.id);
	expect(ids.indexOf("n7")).toBeLessThan(ids.indexOf("n5"));
});
it("rejects invalid final states without losing redo or allocating IDs", async () => {
	const session = await example();
	await commit(session, create("table", "extra"));
	session.undo();
	const saved = session.save();
	const cases: [GraphCommand, RegExp][] = [
		[connect(port("n4", "table"), "n5"), /cycle/],
		[connect(port("n5", "table"), "n3"), /table/],
		[connect(port("n5", "table")), /table/],
		[{ kind: "delete", nodeIds: ["absent"] }, /Unknown/],
		[{ kind: "setExpression", nodeId: "n3", expression: "sum()" }, /Code/],
		[{ kind: "rename", nodeId: "n3", name: "orders" }, /Duplicate/],
		[create("constructor", "bad"), /Unknown component/],
	];
	for (const [command, reason] of cases) {
		const edit = request(session, create("number", "temp"), command);
		const preview = session.previewGraphEdit(edit);
		expect(preview).toMatchObject({
			status: "rejected",
			message: expect.stringMatching(reason),
		});
		expect(await session.commitGraphEdit(edit)).toEqual(preview);
		expect(session.save()).toBe(saved);
		expect(session.canRedo).toBe(true);
	}
});
it("validates native projects before exposing their graph", async () => {
	const session = await example();
	const doc = JSON.parse(session.save());
	for (const invalid of [
		{ ...doc, format: "unknown" },
		{ ...doc, next: 2 },
		{ ...doc, revision: -1 },
		{ ...doc, items: [...doc.items, doc.items[0]] },
		{ ...doc, items: doc.items.slice(1) },
		{ ...doc, items: [{ ...doc.items[0], operation: "toString" }] },
		{ ...doc, items: [{ ...doc.items[2], values: [{}] }] },
	])
		expect(() => StructuredGraph.open(JSON.stringify(invalid))).toThrow();
});
it("validates binding types after an insert and its repair", async () => {
	const session = await example();
	const insert: GraphCommand = {
		kind: "insert",
		operationId: "filter",
		target: port("n5", "table"),
		values: [""],
	};
	const temporary = connect(port("n5", "table"), "n3");
	expect(
		session.previewGraphEdit(request(session, temporary, insert)).status,
	).toBe("rejected");
	await commit(session, temporary, insert, connect(port("n6", "table"), "n1"));
	const filter = session.readGraph().nodes.find((n) => n.id === "n6");
	expect(filter?.inputs[1]?.binding).toEqual({ kind: "unbound" });
	expect(
		session.discover({
			graphId: "demo",
			revision: 2,
			context: { kind: "append", producer: port("n3") },
		}),
	).toEqual({ kind: "components", components: [] });
});
it("moving to an existing consumer detaches every other use and checks the operation", async () => {
	const session = await example();
	await commit(session, create("join", "second", "n4"));
	await commit(session, {
		kind: "move",
		nodeId: "n4",
		target: port("n5", "table"),
	});
	const edges = graphEdges(session.readGraph());
	expect(edges).toContainEqual({
		source: port("n4"),
		target: port("n5", "table"),
	});
	expect(edges).toContainEqual({
		source: port("n1"),
		target: port("n6", "table"),
	});
	expect(
		session.previewGraphEdit(
			request(session, {
				kind: "move",
				nodeId: "n1",
				target: port("n6", "table"),
			}),
		),
	).toMatchObject({
		status: "rejected",
		message: expect.stringMatching(/filter/),
	});
});
it("stops history and edits at the last representable revision", async () => {
	const data = JSON.parse((await example()).save());
	const session = StructuredGraph.open(
		JSON.stringify({ ...data, revision: Number.MAX_SAFE_INTEGER - 2 }),
	);
	await commit(session, { kind: "rename", nodeId: "n1", name: "renamed" });
	expect(session.canUndo).toBe(true);
	session.undo();
	const before = session.save();
	expect(session.canUndo).toBe(false);
	expect(session.canRedo).toBe(false);
	session.redo();
	session.undo();
	expect(
		await session.commitGraphEdit(request(session, create("table", "new"))),
	).toMatchObject({ status: "rejected", message: "Revision limit reached." });
	expect(session.save()).toBe(before);
});
it("reports creation limits in discovery and allows edits that need no new ID", async () => {
	const saved = JSON.parse((await example()).save());
	for (const field of ["revision", "next"]) {
		const session = StructuredGraph.open(
			JSON.stringify({ ...saved, [field]: Number.MAX_SAFE_INTEGER }),
		);
		const { revision, graphId } = session.readGraph();
		const query = { graphId, revision, context: { kind: "source" as const } };
		const message =
			field === "revision"
				? "Revision limit reached."
				: "Node ID limit reached.";
		expect(session.discover(query)).toEqual({ kind: "unavailable", message });
		expect(session.discover({ ...query, revision: revision - 1 })).toEqual({
			kind: "conflict",
		});
		expect(
			session.previewGraphEdit(request(session, create("table", "extra"))),
		).toEqual({ status: "rejected", message });
		if (field === "next")
			await commit(session, { kind: "rename", nodeId: "n1", name: "changed" });
	}
});
it("marks the filter minimum optional and accepts the offered default", async () => {
	const session = await example();
	const producer = port("n1");
	const result = session.discover({
		graphId: "demo",
		revision: 1,
		context: { kind: "append", producer },
	});
	if (result.kind !== "components") throw Error(result.kind);
	const choice = result.components.find((c) => c.key === "filter");
	if (!choice) throw Error("Missing Filter");
	expect(choice.arguments[0]?.optional).toBe(true);
	await commit(session, {
		kind: "create",
		operationId: choice.key,
		producer,
		name: choice.name,
		values: choice.defaults,
	});
	expect(
		session.readGraph().nodes.find((n) => n.name === choice.name)?.inputs[1]
			?.binding.kind,
	).toBe("unbound");
});

it("keeps required gaps and resets optional ports across deletion, reload and repair", async () => {
	const session = await example();
	const original = session.readGraph();
	await commit(session, { kind: "delete", nodeIds: ["n1", "n3"] });
	const deleted = session.readGraph().nodes;
	const reopened = StructuredGraph.open(session.save());
	expect(
		reopened
			.readGraph()
			.nodes.find((n) => n.id === "n4")
			?.inputs.map((p) => p.binding.kind),
	).toEqual(["missing", "unbound"]);
	expect(reopened.readGraph().nodes).toEqual(deleted);
	await commit(reopened, connect(port("n4", "table"), "n2"));
	expect(graphEdges(reopened.readGraph())).toHaveLength(3);
	session.undo();
	expect(session.readGraph().nodes).toEqual(original.nodes);
	session.redo();
	expect(session.readGraph().nodes).toEqual(deleted);
});

it("does not treat a missing table as a wire for insertion, move or bypass", async () => {
	const session = await example();
	await commit(session, create("filter", "another", "n2"), {
		kind: "delete",
		nodeIds: ["n1"],
	});
	const { graphId, revision } = session.readGraph();
	const target = port("n4", "table");
	expect(
		session.discover({
			graphId,
			revision,
			context: { kind: "insert", target },
		}),
	).toMatchObject({ kind: "components", components: [] });
	const commands: GraphCommand[] = [
		{ kind: "insert", target, operationId: "filter", values: [""] },
		{ kind: "move", nodeId: "n6", target },
		{ kind: "bypass", nodeIds: ["n4"] },
	];
	for (const c of commands)
		expect(session.previewGraphEdit(request(session, c)).status).toBe(
			"rejected",
		);
});

it("exposes the same optional input on an existing filter card", async () => {
	const session = StructuredGraph.create("example");
	await commit(session, create("table", "table"), {
		...create("filter", "filter", "n1"),
		values: [""],
	} as GraphCommand);
	const filter = () => {
		const n = session.readGraph().nodes.find((n) => n.name === "filter");
		if (!n) throw Error("No filter");
		return n;
	};
	expect(filter().parameters?.arguments[0]).toMatchObject({
		label: "minimum",
		optional: true,
		widget: "float",
		choices: [],
	});
	const change = (value: string): GraphCommand => ({
		kind: "configure",
		operationId: "filter",
		nodeId: filter().id,
		values: [value],
	});
	await commit(session, change("0"));
	expect(filter().parameters?.defaults).toEqual(["0"]);
	await commit(session, change(""));
	expect(filter().inputs[1]?.binding.kind).toBe("unbound");
});

it("distinguishes connected minimums from numeric names and literals", async () => {
	const session = await example();
	const filter = () => session.readGraph().nodes.find((n) => n.id === "n4");
	const set = (value: string): GraphCommand => ({
		kind: "configure",
		operationId: "filter",
		nodeId: "n4",
		values: [value],
	});
	await commit(session, { kind: "rename", nodeId: "n3", name: "0" });
	expect(filter()?.parameters?.defaults).toEqual(["From 0"]);
	expect(filter()?.parameters?.arguments[0]?.choices).toEqual(["From 0"]);
	expect(
		session.previewGraphEdit(request(session, set("From orders"))).status,
	).toBe("rejected");
	await commit(session, set("0"));
	expect(filter()?.inputs[1]?.binding).toEqual({ kind: "literal", value: 0 });
	const arg = filter()?.parameters?.arguments[0];
	if (!arg) throw Error("Missing minimum");
	expect(argumentChoices(arg, session.readGraph(), "n4")).toEqual(["From 0"]);
	expect(feedPort(session.readGraph(), arg, "0")).toBeUndefined();
	expect(feedPort(session.readGraph(), arg, "From 0")).toEqual(port("n3"));
	expect(refreshFeed(session.readGraph(), arg, port("n3"), "From limit")).toBe(
		"From 0",
	);
	await commit(session, set("From 0"));
	expect(filter()?.inputs[1]?.binding).toEqual({
		kind: "connection",
		source: port("n3"),
	});
	await commit(session, set(""));
	expect(filter()?.inputs[1]?.binding.kind).toBe("unbound");
});

it("offers only independent table feeds for Join right and restores bindings on undo", async () => {
	const session = await example();
	await commit(
		session,
		create("filter", "downstream", "n5"),
		create("table", "later"),
	);
	const join = () => session.readGraph().nodes.find((n) => n.id === "n5");
	const set = (value: string): GraphCommand => ({
		kind: "configure",
		operationId: "join",
		nodeId: "n5",
		values: [value],
	});
	expect(join()?.parameters?.arguments[0]).toMatchObject({
		label: "right",
		optional: true,
		editor: "feed",
		choices: ["rates"],
	});
	const arg = join()?.parameters?.arguments[0];
	if (!arg) throw Error("Missing right");
	expect(argumentChoices(arg, session.readGraph(), "n5")).toEqual([
		"orders",
		"rates",
		"clean",
		"later",
	]);
	expect(feedPort(session.readGraph(), arg, "later")).toEqual(port("n7"));
	expect(feedPort(session.readGraph(), arg, "downstream")).toBeUndefined();
	expect(join()?.parameters?.defaults).toEqual(["rates"]);
	for (const value of ["limit", "report", "downstream", "unknown"])
		expect(session.previewGraphEdit(request(session, set(value))).status).toBe(
			"rejected",
		);
	await commit(session, set("later"));
	expect(join()?.inputs[1]?.binding).toEqual({
		kind: "connection",
		source: port("n7"),
	});
	await commit(session, set(""));
	expect(join()?.inputs[1]?.binding.kind).toBe("unbound");
	session.undo();
	expect(join()?.parameters?.defaults).toEqual(["later"]);
});

it("validates wire targets without publishing a snapshot per port", async () => {
	const session = await example();
	const { graphId, revision } = session.readGraph();
	const freeze = vi.spyOn(snapshots, "immutableGraph");
	try {
		const result = session.discover({
			graphId,
			revision,
			context: { kind: "targets", producer: port("n5") },
		});
		if (result.kind !== "targets") throw Error("Missing targets");
		expect(
			result.choices.find(
				(c) => c.target.nodeId === "n4" && c.target.portId === "table",
			)?.preview.status,
		).toBe("rejected");
		session.discover({
			graphId,
			revision,
			context: { kind: "targets", producer: port("n2") },
		});
		expect(freeze).not.toHaveBeenCalled();
	} finally {
		freeze.mockRestore();
	}
});

it("keeps only the selected option on each connected card", () => {
	const items = [
		{ id: "n1", name: "left", operation: "table", values: [] },
		{ id: "n2", name: "other", operation: "table", values: [] },
		...Array.from({ length: 100 }, (_, i) => ({
			id: "n" + (i + 3),
			name: "join" + i,
			operation: "join",
			values: ["n1", "n2"],
		})),
	];
	const graph = StructuredGraph.open(
		JSON.stringify({
			format: "structured-1",
			graphId: "wide",
			revision: 0,
			next: 103,
			items,
		}),
	).readGraph();
	expect(
		graph.nodes.flatMap((n) => n.parameters?.arguments[0]?.choices ?? []),
	).toEqual(Array(100).fill("other"));
});

it("edits the required Number literal on the card through history", async () => {
	const session = await example();
	const card = () =>
		session.readGraph().nodes.find((n) => n.id === "n3")?.parameters;
	expect(card()).toMatchObject({
		defaults: ["12"],
		arguments: [
			{ label: "value", widget: "float", optional: false, choices: [] },
		],
	});
	const change = (value: string): GraphCommand => ({
		kind: "configure",
		nodeId: "n3",
		operationId: "number",
		values: [value],
	});
	for (const invalid of ["", " ", "-0", "NaN", "Infinity", "From limit"])
		expect(
			session.previewGraphEdit(request(session, change(invalid))),
		).toMatchObject({
			status: "rejected",
			message: "Enter a finite number other than negative zero.",
		});
	await commit(session, change("0"));
	expect(card()?.defaults).toEqual(["0"]);
	expect(session.previewGraphEdit(request(session, change("0"))).status).toBe(
		"unchanged",
	);
	session.undo();
	expect(card()?.defaults).toEqual(["12"]);
	session.redo();
	expect(card()?.defaults).toEqual(["0"]);
});
it("labels each card by its operation without storing the label", async () => {
	const session = await example();
	const labels = session.readGraph().nodes.map((n) => [n.name, n.label]);
	expect(Object.fromEntries(labels)).toEqual({
		orders: "Table",
		rates: "Table",
		limit: "Number",
		clean: "Filter",
		report: "Join",
	});
	expect(session.save()).not.toContain("label");
});
it("announces each committed change to its subscribers and nothing else", async () => {
	const graph = StructuredGraph.create("observed");
	const seen: number[] = [];
	const failing = graph.subscribe(() => {
		throw Error("Listener failed.");
	});
	const leave = graph.subscribe(() => {
		seen.push(graph.readGraph().revision);
	});
	await commit(graph, create("table", "orders"));
	expect(seen).toEqual([1]);
	const refused = request(graph, {
		kind: "rename",
		nodeId: "absent",
		name: "x",
	});
	expect((await graph.commitGraphEdit(refused)).status).toBe("rejected");
	expect(graph.redo()).toBeUndefined();
	expect(seen).toEqual([1]);
	expect(graph.undo()).toBe(graph.readGraph());
	expect(seen).toEqual([1, 2]);
	failing();
	leave();
	expect(graph.redo()?.revision).toBe(3);
	expect(seen).toEqual([1, 2]);
});
it("shows every subscriber each revision once and in order when one of them edits", async () => {
	const graph = StructuredGraph.create("observed");
	const read = () => ({
		revision: graph.readGraph().revision,
		position: graph.historyPosition,
		undo: graph.canUndo,
		redo: graph.canRedo,
	});
	const first: unknown[] = [];
	const last: unknown[] = [];
	const nested: unknown[] = [];
	graph.subscribe(() => {
		first.push(read());
		const { revision } = graph.readGraph();
		if (revision === 1)
			nested.push(
				graph.commitGraphEdit(request(graph, create("table", "rates"))),
			);
		if (revision === 2) nested.push(graph.undo()?.revision);
	});
	graph.subscribe(() => {
		last.push(read());
	});
	await commit(graph, create("table", "orders"));
	const expected = [
		{ revision: 1, position: 1, undo: true, redo: false },
		{ revision: 2, position: 2, undo: true, redo: false },
		{ revision: 3, position: 1, undo: true, redo: true },
	];
	expect(first).toEqual(expected);
	expect(last).toEqual(expected);
	expect(await Promise.all(nested)).toMatchObject([
		{ status: "committed", revision: 2 },
		3,
	]);
	expect(read()).toEqual(expected[2]);
	expect(graph.readGraph().nodes.map((n) => n.name)).toEqual(["orders"]);
});
it("rejects unsupported attachments without applying the command", async () => {
	const session = StructuredGraph.create("demo");
	const edit = {
		...request(session, create("table", "orders")),
		attachment: {
			index: 0,
			file: {
				name: "test.csv",
				size: 1,
				arrayBuffer: async () => new ArrayBuffer(1),
			},
		},
	};
	expect(session.previewGraphEdit(edit).status).toBe("rejected");
	expect((await session.commitGraphEdit(edit)).status).toBe("rejected");
	expect(session.readGraph().nodes).toHaveLength(0);
});
it("marks the connected table inputs where a step can be inserted", async () => {
	const session = await example();
	const marked = () =>
		session
			.readGraph()
			.nodes.flatMap((n) =>
				n.inputs.filter((p) => p.insertable).map((p) => n.name + "." + p.id),
			);
	expect(marked()).toEqual(["clean.table", "report.table", "report.right"]);
	await commit(session, connect(port("n5", "right")));
	expect(marked()).toEqual(["clean.table", "report.table"]);
});
it("offers moves only for a filter, and says why another step cannot be bypassed", async () => {
	const session = await example();
	const actions = (nodeId: string) => {
		const { graphId, revision } = session.readGraph();
		const context = { kind: "actions", nodeId } as const;
		const found = session.discover({ graphId, revision, context });
		if (found.kind !== "actions") throw Error(found.kind);
		return found.choices.map(({ label, preview }) => [
			label,
			preview.status === "rejected" ? preview.message : preview.status,
		]);
	};
	const refused = "Only a filter can be bypassed or moved.";
	expect(actions("n4")).toEqual([
		["Bypass", "ready"],
		["report.table", "unchanged"],
		["report.right", "ready"],
		["Delete", "ready"],
	]);
	for (const id of ["n1", "n3", "n5"])
		expect(actions(id)).toEqual([
			["Bypass", refused],
			["Delete", "ready"],
		]);
});
it("offers the outputs of the right type for an input, and explains a cycle", async () => {
	const session = await example();
	const { graphId, revision } = session.readGraph();
	const found = session.discover({
		graphId,
		revision,
		context: { kind: "sources", target: port("n4", "table") },
	});
	if (found.kind !== "sources") throw Error(found.kind);
	expect(found.choices.map((c) => [c.name, c.preview.status])).toEqual([
		["orders", "unchanged"],
		["rates", "ready"],
		["clean", "rejected"],
		["report", "rejected"],
	]);
	expect(found.choices.at(-1)?.preview).toMatchObject({
		message: "This edit would create a cycle.",
	});
});
