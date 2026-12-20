import type { GraphInput, GraphNode, GraphSnapshot } from "./graph";
import { graphEdges } from "./graph";
import { immutableGraph } from "./session";

// Native references are IDs. Numeric literals and disconnected optional inputs
// need neither expression text nor execution results.
export type Slot = string | number | null;
export interface Item {
	id: string;
	name: string;
	operation: Operation;
	values: Slot[];
}
export interface Document {
	graphId: string;
	revision: number;
	next: number;
	items: Item[];
}
interface Input {
	id: string;
	role: GraphInput["role"];
	type: "table" | "number";
	required: boolean;
}
const table: Input = {
	id: "table",
	role: "primary",
	type: "table",
	required: true,
};
export const operations = {
	table: { label: "Table", type: "table", inputs: [] },
	number: {
		label: "Number",
		type: "number",
		inputs: [
			{ id: "value", role: "parameter", type: "number", required: true },
		],
	},
	filter: {
		label: "Filter",
		type: "table",
		inputs: [
			table,
			{ id: "minimum", role: "parameter", type: "number", required: false },
		],
	},
	join: {
		label: "Join",
		type: "table",
		inputs: [
			table,
			{ id: "right", role: "secondary", type: "table", required: false },
		],
	},
} as const satisfies Record<
	string,
	{ label: string; type: string; inputs: readonly Input[] }
>;
export type Operation = keyof typeof operations;
export function operation(key: string): Operation {
	if (typeof key !== "string" || !Object.hasOwn(operations, key))
		throw Error("Unknown component.");
	return key as Operation;
}
export function validNumber(value: unknown): value is number {
	return (
		typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)
	);
}
function check(item: Item, next: number) {
	if (
		typeof item.id !== "string" ||
		!/^n[1-9][0-9]*$/.test(item.id) ||
		Number(item.id.slice(1)) >= next
	)
		throw Error("Invalid node ID.");
	if (typeof item.name !== "string" || !item.name.trim())
		throw Error("Enter a name.");
	const spec = operations[operation(item.operation)];
	if (!Array.isArray(item.values) || item.values.length !== spec.inputs.length)
		throw Error("Invalid input count.");
	return {
		id: item.id,
		name: item.name,
		operation: item.operation,
		values: [...item.values],
	};
}
export function openDocument(text: string): Document {
	const data = JSON.parse(text);
	if (data?.format !== "structured-1" || !Array.isArray(data.items))
		throw Error("Invalid structured project.");
	const { graphId, revision, next } = data;
	return {
		graphId,
		revision,
		next,
		items: data.items.map((item: Item) => check(item, next)),
	};
}
function binding(
	item: Item,
	port: Input,
	value: Slot | undefined,
	items: Map<string, Item>,
): GraphInput {
	if (value === "missing()" && port.required && port.type === "table")
		return { ...port, binding: { kind: "missing" } };
	if (value === null && !port.required)
		return { ...port, binding: { kind: "unbound" } };
	if (validNumber(value) && port.type === "number")
		return { ...port, binding: { kind: "literal", value } };
	if (item.operation === "number") throw Error("Enter a finite number.");
	if (typeof value !== "string")
		throw Error("Choose a " + port.type + " input.");
	const parent = items.get(value);
	if (!parent) throw Error("Input refers to a missing step.");
	if (operations[parent.operation].type !== port.type)
		throw Error("Choose a " + port.type + " input.");
	return {
		...port,
		binding: {
			kind: "connection",
			source: { nodeId: value, portId: "result" },
		},
	};
}
// Stable dependency order is derived from the native declaration order.
export function project(doc: Document): GraphSnapshot {
	if (
		typeof doc.graphId !== "string" ||
		!Number.isSafeInteger(doc.next) ||
		doc.next < 1 ||
		!Number.isSafeInteger(doc.revision) ||
		doc.revision < 0 ||
		Object.is(doc.revision, -0)
	)
		throw Error("Invalid document identity or version.");
	const items = new Map<string, Item>();
	const names = new Set<string>();
	for (const item of doc.items) {
		check(item, doc.next);
		if (items.has(item.id) || names.has(item.name))
			throw Error("Duplicate node ID or name.");
		items.set(item.id, item);
		names.add(item.name);
	}
	const ready: GraphNode[] = [];
	const pending = new Map<string, number>();
	const uses = new Map<string, GraphNode[]>();
	for (const item of doc.items) {
		const spec = operations[item.operation];
		const node: GraphNode = {
			id: item.id,
			name: item.name,
			inputs: spec.inputs.map((port, i) =>
				binding(item, port, item.values[i], items),
			),
			outputs: [{ id: "result", type: spec.type }],
		};
		let count = 0;
		for (const input of node.inputs)
			if (input.binding.kind === "connection") {
				const parent = input.binding.source.nodeId;
				const children = uses.get(parent) ?? [];
				children.push(node);
				uses.set(parent, children);
				count++;
			}
		if (count) pending.set(node.id, count);
		else ready.push(node);
	}
	for (const node of ready)
		for (const child of uses.get(node.id) ?? []) {
			const count = (pending.get(child.id) ?? 0) - 1;
			pending.set(child.id, count);
			if (!count) ready.push(child);
		}
	if (ready.length !== items.size)
		throw Error("This edit would create a cycle.");
	const graph = immutableGraph(
		{
			graphId: doc.graphId,
			nodes: ready,
			capabilities: { source: false, execution: false, history: true },
		},
		doc.revision,
	);
	graphEdges(graph);
	return graph;
}
