import { expect, it, vi } from "vitest";
import {
	type ComponentDescriptor,
	DiscoveryCursor,
	type DiscoveryRequest,
	type DiscoveryResult,
	discoverGraph,
	type GraphEdit,
	type GraphSnapshot,
} from "./index";

it("keeps method identity, typed defaults and unsupported reasons across async discovery", async () => {
	const [base] = components();
	if (!base) throw Error("Expected a component.");
	const method: ComponentDescriptor = {
		...base,
		key: "example.Table.take",
		qualifiedName: "example.Table.take",
		documentation: "Select a range of rows.",
		arguments: [
			{
				label: "range",
				type: "Range | Integer",
				choices: [],
				optional: true,
				defaultExpression: "..First",
			},
		],
		defaults: [""],
		unavailable: "Range editing is unavailable.",
	};
	const cursor = new DiscoveryCursor(
		{
			async discover() {
				return { kind: "components", components: [method] };
			},
		},
		() => graph,
	);
	const response = await cursor.query({ kind: "append", producer });
	expect(JSON.parse(JSON.stringify(response))).toEqual({
		graphId: graph.graphId,
		revision: graph.revision,
		kind: "components",
		components: [method],
	});
});

const producer = { nodeId: "source", portId: "out" };
const from = { nodeId: "join", portId: "left" };
const graph: GraphSnapshot = {
	graphId: "example",
	revision: 4,
	capabilities: { source: false, execution: false, history: true },
	nodes: [
		{
			id: "source",
			name: "items",
			inputs: [],
			outputs: [
				{ id: "out", type: "table" },
				{ id: "other", type: "table" },
			],
		},
		{
			id: "join",
			name: "merge",
			outputs: [],
			inputs: [
				{
					id: "left",
					role: "primary",
					type: "table",
					required: true,
					binding: { kind: "connection", source: producer },
				},
				{
					id: "right",
					role: "secondary",
					type: "table",
					required: false,
					binding: { kind: "unbound" },
				},
			],
		},
	],
};
const request: DiscoveryRequest = {
	graphId: graph.graphId,
	revision: graph.revision,
	context: { kind: "targets", producer },
};
const components = () => [
	{
		key: "merge",
		category: "Transform",
		aliases: ["join"],
		label: "Merge",
		name: "merge",
		result: "Table",
		arguments: [],
		defaults: [],
	},
];
function planner() {
	return {
		previewGraphEdit: vi.fn((edit: GraphEdit) =>
			edit.commands[0]?.kind === "swapInputs"
				? { status: "rejected" as const, message: "Required input." }
				: {
						status: "ready" as const,
						description: "Connect",
						affected: ["join"],
					},
		),
	};
}
it("returns a single serialisable batch with the exact commands the planner previewed", () => {
	const editor = planner();
	for (const start of [undefined, from]) {
		const response = discoverGraph(
			graph,
			{ ...request, context: { kind: "targets", producer, from: start } },
			editor,
			components,
		);
		if (response.kind !== "targets") throw Error(response.kind);
		expect(JSON.parse(JSON.stringify(response))).toEqual(response);
		expect(response.choices.map((c) => c.name)).toEqual([
			"merge.left",
			"merge.right",
		]);
		for (const choice of response.choices) {
			expect(editor.previewGraphEdit).toHaveBeenCalledWith({
				graphId: "example",
				baseRevision: 4,
				commands: [choice.command],
			});
			expect(choice.preview.status).toBe(start ? "rejected" : "ready");
		}
		expect(response.choices[1]?.command).toEqual(
			start
				? {
						kind: "swapInputs",
						first: from,
						second: { nodeId: "join", portId: "right" },
					}
				: {
						kind: "setInput",
						target: { nodeId: "join", portId: "right" },
						binding: { kind: "connection", source: producer },
					},
		);
	}
	expect(editor.previewGraphEdit).toHaveBeenCalledTimes(4);
});
it("checks context, graph identity and the precise output before planning", () => {
	const editor = planner();
	const provide = vi.fn(components);
	for (const query of [
		{ ...request, revision: 3 },
		{ ...request, graphId: "other" },
	]) {
		expect(discoverGraph(graph, query, editor, provide).kind).toBe("conflict");
	}
	const lookup = (context: DiscoveryRequest["context"]) =>
		discoverGraph(graph, { ...request, context }, editor, provide);
	expect(
		lookup({
			kind: "targets",
			producer: { ...producer, portId: "other" },
			from,
		}).kind,
	).toBe("unavailable");
	expect(lookup({ kind: "append", producer: from }).kind).toBe("unavailable");
	expect(lookup({ kind: "insert", target: producer }).kind).toBe("unavailable");
	expect(editor.previewGraphEdit).not.toHaveBeenCalled();
	expect(provide).not.toHaveBeenCalled();
	const context = { kind: "append" as const, producer };
	expect(lookup(context)).toEqual({
		kind: "components",
		components: components().map((c) => ({ ...c, producer })),
	});
	expect(provide).toHaveBeenCalledWith(context);
});
it("drops superseded responses and errors at the same revision, after edits and after closing", async () => {
	let active: GraphSnapshot | undefined = graph;
	const pending: Array<{
		resolve: (value: DiscoveryResult) => void;
		reject: (error: unknown) => void;
	}> = [];
	const cursor = new DiscoveryCursor(
		{
			discover: () =>
				new Promise<DiscoveryResult>((resolve, reject) =>
					pending.push({ resolve, reject }),
				),
		},
		() => active,
	);
	const query = () => cursor.query(request.context);
	const reply = { kind: "targets" as const, choices: [] };
	const first = query(),
		second = query();
	pending[1]?.resolve(reply);
	expect(await second).toEqual({ ...reply, graphId: "example", revision: 4 });
	pending[0]?.reject(Error("old"));
	expect(await first).toBeUndefined();
	const changed = query();
	active = { ...graph, revision: 5 };
	pending[2]?.resolve(reply);
	expect(await changed).toBeUndefined();
	const closed = query();
	cursor.cancel();
	pending[3]?.resolve(reply);
	expect(await closed).toBeUndefined();
	const switched = query();
	active = { ...graph, revision: 5, graphId: "different" };
	pending[4]?.resolve(reply);
	expect(await switched).toBeUndefined();
	const failed = query();
	pending[5]?.reject(Error("offline"));
	await expect(failed).rejects.toThrow("offline");
	active = undefined;
	expect(await query()).toBeUndefined();
});
it("offers source and insertion descriptors in their original context", () => {
	for (const context of [
		{ kind: "source" as const },
		{ kind: "insert" as const, target: from },
	]) {
		const provide = vi.fn(components);
		expect(
			discoverGraph(graph, { ...request, context }, planner(), provide),
		).toEqual({ kind: "components", components: components() });
		expect(provide).toHaveBeenCalledWith(context);
	}
});
it("discards partial choices and surfaces current conflicts for refresh", async () => {
	let calls = 0;
	const cursor = new DiscoveryCursor(
		{
			discover(query) {
				return discoverGraph(
					graph,
					query,
					{
						previewGraphEdit() {
							if (++calls === 1)
								return {
									status: "ready",
									affected: ["join"],
									description: "Connect",
								};
							return { status: "conflict", revision: 5 };
						},
					},
					components,
				);
			},
		},
		() => graph,
	);
	expect(await cursor.query(request.context)).toEqual({
		kind: "conflict",
		graphId: graph.graphId,
		revision: graph.revision,
	});
	expect(calls).toBe(2);
});

it("supports read-only discovery without an edit planner and rejects wire previews", () => {
	const list = vi.fn(components);
	const append = { ...request, context: { kind: "append" as const, producer } };
	expect(discoverGraph(graph, append, undefined, list)).toEqual({
		kind: "components",
		components: components().map((c) => ({ ...c, producer })),
	});
	for (const stale of [
		{ ...append, revision: 0 },
		{ ...append, graphId: "other" },
	]) {
		expect(discoverGraph(graph, stale, undefined, list)).toEqual({
			kind: "conflict",
		});
	}
	expect(
		discoverGraph(
			graph,
			{
				...append,
				context: {
					kind: "append",
					producer: { ...producer, portId: "missing" },
				},
			},
			undefined,
			list,
		).kind,
	).toBe("unavailable");
	expect(discoverGraph(graph, request, undefined, list).kind).toBe(
		"unavailable",
	);
	expect(list).toHaveBeenCalledTimes(1);
});
it("rejects missing append producers before invoking the descriptor provider", () => {
	const list = vi.fn(components);
	const malformed = JSON.parse('{"kind":"append"}');
	expect(
		discoverGraph(graph, { ...request, context: malformed }, undefined, list)
			.kind,
	).toBe("unavailable");
	expect(list).not.toHaveBeenCalled();
});
