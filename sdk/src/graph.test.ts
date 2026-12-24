import { expect, it } from "vitest";
import {
	type GraphInput,
	type GraphSnapshot,
	graphEdges,
	WorkflowSession,
} from "./index";

const input: GraphInput = {
	id: "items",
	type: "records",
	role: "primary",
	required: true,
	binding: {
		kind: "connection",
		source: { nodeId: "split", portId: "matched" },
	},
};
const split = {
	id: "split",
	name: "Split",
	inputs: [],
	outputs: [
		{ id: "matched", type: "records" },
		{ id: "other", type: "records" },
	],
};
const select = { id: "select", name: "Select", inputs: [input], outputs: [] };
const graph: GraphSnapshot = {
	graphId: "structured",
	revision: 0,
	capabilities: { source: false, execution: false, history: true },
	nodes: [split, select],
};

it("derives fan-out from a data-only graph with multiple outputs and no runtime", () => {
	const snapshot = {
		...graph,
		nodes: [split, select, { ...select, id: "again" }],
	};
	expect(graphEdges(JSON.parse(JSON.stringify(snapshot)))).toEqual(
		["select", "again"].map((nodeId) => ({
			source: { nodeId: "split", portId: "matched" },
			target: { nodeId, portId: "items" },
		})),
	);
});

it("checks identity, ordering and output references", () => {
	for (const nodes of [
		[split, split],
		[select, split],
		[{ ...split, outputs: [...split.outputs, ...split.outputs] }],
		[{ ...split, outputs: [] }, select],
		[split, { ...select, inputs: [input, input] }],
		[split, { ...select, inputs: [input, { ...input, id: "second" }] }],
	])
		expect(() => graphEdges({ ...graph, nodes })).toThrow();
});

it("preserves empty optional ports and rejects invalid committed values", () => {
	const read = (port: GraphInput) =>
		graphEdges({ ...graph, nodes: [{ ...select, inputs: [port] }] });
	expect(
		read({ ...input, required: false, binding: { kind: "unbound" } }),
	).toEqual([]);
	expect(() => read({ ...input, binding: { kind: "unbound" } })).toThrow(
		/required/i,
	);
	expect(() =>
		read({ ...input, binding: { kind: "literal", value: NaN } }),
	).toThrow(/finite/);
});

it("reads structured data through the session without evaluation", () => {
	const inputs: GraphInput[] = [
		input,
		{
			...input,
			id: "excluded",
			role: "secondary",
			binding: {
				kind: "connection",
				source: { nodeId: "split", portId: "other" },
			},
		},
		{
			...input,
			id: "predicate",
			role: "parameter",
			binding: { kind: "expression", text: "amount > 0" },
		},
		{ ...input, id: "mode", role: "parameter", binding: { kind: "default" } },
	];
	const nodes = [split, { ...select, inputs }];
	let evaluations = 0;
	const session = new WorkflowSession(
		{ source: "", steps: [], logs: [] },
		{
			graph: () => ({ ...graph, nodes }),
			async evaluate() {
				evaluations++;
				throw Error("No execution");
			},
			close() {},
		},
	);
	const snapshot = session.readGraph();
	if (!snapshot) throw Error("Expected a structured graph");
	expect(session.readGraph()).toBe(snapshot);
	expect(JSON.parse(JSON.stringify(snapshot))).toEqual({ ...graph, nodes });
	expect(graphEdges(snapshot).map((edge) => edge.source.portId)).toEqual([
		"matched",
		"other",
	]);
	expect(evaluations).toBe(0);
	session.close();
});

it("rejects an adapter changing graph identity between revisions", () => {
	let graphId = "original";
	const session = new WorkflowSession(
		{ source: "", steps: [], logs: [] },
		{
			graph: () => ({ ...graph, graphId }),
			async evaluate() {
				throw Error("No execution");
			},
			close() {},
		},
	);
	expect(session.readGraph()?.graphId).toBe("original");
	session.discard();
	graphId = "different";
	expect(() => session.readGraph()).toThrow(/Graph ID changed/);
	session.close();
});

it("isolates cached graphs from adapter and reader mutations", () => {
	const source = { nodeId: "split", portId: "matched" };
	const outputs = split.outputs.map((port) => ({ ...port }));
	const inputs: GraphInput[] = [
		{ ...input, binding: { kind: "connection", source } },
	];
	const nodes = [
		{ ...split, outputs },
		{ ...select, inputs },
	];
	const capabilities = { ...graph.capabilities };
	const session = new WorkflowSession(
		{ source: "", steps: [], logs: [] },
		{
			graph: () => ({ ...graph, nodes, capabilities }),
			async evaluate() {
				throw Error("No execution");
			},
			close() {},
		},
	);
	const first = session.readGraph();
	if (!first) throw Error("Expected a graph");
	nodes.shift();
	outputs.pop();
	source.portId = "other";
	inputs.pop();
	capabilities.history = false;
	expect(session.readGraph()).toBe(first);
	expect(first).toEqual(graph);
	const edge = graphEdges(first)[0];
	if (!edge) throw Error("Expected an edge");
	expect(Reflect.set(edge.source, "portId", "other")).toBe(false);
	expect(Reflect.set(first.nodes, "length", 0)).toBe(false);
	expect(Reflect.set(first.capabilities, "history", false)).toBe(false);
	expect(session.readGraph()).toEqual(graph);
	session.close();
});

it("omits circular adapter metadata at every graph boundary", () => {
	const metadata: { self?: unknown } = {};
	metadata.self = metadata;
	class AdapterArray<T> extends Array<T> {
		toJSON() {
			return metadata;
		}
	}
	const source = { nodeId: "split", portId: "matched", metadata };
	const binding = { kind: "connection" as const, source, metadata };
	const compatibleSources = ["split"];
	const arg = {
		label: "value",
		portId: "value-port",
		outputChoicePrefix: "From ",
		file: { accept: ".csv", name: "orders.csv" },
		choices: ["a"],
		feeds: ["split"],
		optional: false,
	};
	const parameters = {
		key: "key",
		label: "Select",
		name: "select",
		category: "group",
		aliases: [],
		result: "records",
		defaults: ["a"],
		arguments: [arg],
	};
	const flags = {
		connect: true,
		rename: true,
		setExpression: true,
		createSource: true,
		editSource: false,
	};
	const projection = {
		...graph,
		metadata,
		capabilities: { ...graph.capabilities, ...flags, metadata },
		nodes: [
			{
				...split,
				metadata,
				outputs: split.outputs.map((port) => ({ ...port, metadata })),
			},
			{
				...select,
				metadata,
				parameters: {
					...parameters,
					metadata,
					arguments: AdapterArray.from([{ ...arg, metadata }]),
				},
				inputs: [{ ...input, metadata, binding, compatibleSources }],
			},
		],
	};
	const session = new WorkflowSession(
		{ source: "", steps: [], logs: [] },
		{
			graph: () => ({
				...projection,
				nodes: AdapterArray.from(
					projection.nodes.map((node) => ({
						...node,
						inputs: AdapterArray.from(node.inputs),
						outputs: AdapterArray.from(node.outputs),
					})),
				),
			}),
			async evaluate() {
				throw Error("No execution");
			},
			close() {},
		},
	);
	const snapshot = session.readGraph();
	compatibleSources.pop();
	expect(
		Object.isFrozen(snapshot?.nodes[1]?.inputs[0]?.compatibleSources),
	).toBe(true);
	expect(JSON.parse(JSON.stringify(snapshot))).toEqual({
		...graph,
		capabilities: { ...graph.capabilities, ...flags },
		nodes: [
			split,
			{
				...select,
				parameters,
				inputs: [{ ...input, compatibleSources: ["split"] }],
			},
		],
	});
	expect(Object.isFrozen(metadata)).toBe(false);
	session.close();
});
it("keeps whether a step can be inserted on an input", () => {
	const session = new WorkflowSession(
		{ source: "", steps: [], logs: [] },
		{
			graph: () => ({
				...graph,
				nodes: [split, { ...select, inputs: [{ ...input, insertable: true }] }],
			}),
			async evaluate() {
				throw Error("No execution");
			},
			close() {},
		},
	);
	expect(session.readGraph()?.nodes[1]?.inputs[0]?.insertable).toBe(true);
	session.close();
});
