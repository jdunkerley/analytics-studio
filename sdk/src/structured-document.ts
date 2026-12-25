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
// Both counters stay safe integers, so a document that has used one up is full.
export const hasRevision = ({ revision }: Pick<Document, "revision">) =>
	revision < Number.MAX_SAFE_INTEGER;
export const hasNodeId = ({ next }: Pick<Document, "next">) =>
	next < Number.MAX_SAFE_INTEGER;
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
export function numberArgument(key: "number" | "filter") {
	const input =
		key === "number"
			? operations.number.inputs[0]
			: operations.filter.inputs[1];
	return {
		label: input.id,
		type: input.type,
		widget: "float" as const,
		literal: true,
		optional: !input.required,
		choices: [],
	};
}
export function validNumber(value: unknown): value is number {
	return (
		typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)
	);
}
// A Structured node name can itself be a valid numeric literal.
const numberPrefix = "From ";
export function feedChoice(item: Item) {
	return item.operation === "number" ? numberPrefix + item.name : item.name;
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
	/** Whether the document can take another step. */
	room: boolean,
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
		...(room && port.type === "table" && { insertable: true }),
		binding: {
			kind: "connection",
			source: { nodeId: value, portId: "result" },
		},
	};
}
// A newly released dependency can precede nodes already waiting. Use a
// min-heap so even a wide graph needs no repeated scans of the ready set.
type Candidate = { index: number; node: GraphNode };
function enqueue(heap: Candidate[], entry: Candidate) {
	let i = heap.length;
	while (i > 0) {
		const parent = Math.floor((i - 1) / 2);
		const above = heap[parent];
		if (!above || above.index < entry.index) break;
		heap[i] = above;
		i = parent;
	}
	heap[i] = entry;
}
function dequeue(heap: Candidate[]) {
	const first = heap[0];
	const last = heap.pop();
	if (!first || !last || !heap.length) return first?.node;
	let i = 0;
	while (true) {
		const left = 2 * i + 1;
		const a = heap[left],
			b = heap[left + 1];
		if (!a) break;
		const child = b && b.index < a.index ? b : a;
		if (child.index > last.index) break;
		heap[i] = child;
		i = child === a ? left : left + 1;
	}
	heap[i] = last;
	return first.node;
}

// Stable dependency order is derived from the native declaration order.
export function project(
	doc: Document,
	mode: "preview" | "snapshot" = "snapshot",
): GraphSnapshot {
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
	const ready: Candidate[] = [];
	const nodes: GraphNode[] = [];
	const pending = new Map<string, number>();
	const uses = new Map<string, Candidate[]>();
	const room = hasRevision(doc) && hasNodeId(doc);
	for (const [index, item] of doc.items.entries()) {
		const spec = operations[item.operation];
		const node: GraphNode = {
			id: item.id,
			name: item.name,
			label: spec.label,
			inputs: spec.inputs.map((port, i) =>
				binding(item, port, item.values[i], items, room),
			),
			outputs: [{ id: "result", type: spec.type }],
		};

		const entry = { index, node };
		let count = 0;
		for (const input of node.inputs)
			if (input.binding.kind === "connection") {
				const parent = input.binding.source.nodeId;
				const children = uses.get(parent) ?? [];
				children.push(entry);
				uses.set(parent, children);
				count++;
			}
		if (count) pending.set(node.id, count);
		else enqueue(ready, entry);
	}
	for (let node = dequeue(ready); node; node = dequeue(ready)) {
		nodes.push(node);
		for (const child of uses.get(node.id) ?? []) {
			const count = (pending.get(child.node.id) ?? 0) - 1;
			pending.set(child.node.id, count);
			if (!count) enqueue(ready, child);
		}
	}
	if (nodes.length !== items.size)
		throw Error("This edit would create a cycle.");
	const graph: GraphSnapshot = {
		graphId: doc.graphId,
		nodes,
		revision: doc.revision,
		capabilities: { source: false, execution: false, history: true },
	};
	graphEdges(graph);
	// Target discovery checks each port independently. Only published graphs need card choices.
	if (mode === "preview") return graph;
	const hasNumbers = doc.items.some((n) => n.operation === "number");
	for (const node of nodes) {
		const item = items.get(node.id);
		if (!item || item.operation === "table") continue;
		const source = item.operation === "number";
		const spec = operations[item.operation];
		const value = item.values[source ? 0 : 1];
		const producer = typeof value === "string" ? items.get(value) : undefined;
		const parameters: NonNullable<GraphNode["parameters"]> = {
			key: item.operation,
			name: item.name,
			label: spec.label,
			category: source ? "Sources" : "Transform",
			result: spec.type,
			aliases: [],
			arguments: source
				? [numberArgument("number")]
				: [
						{
							...(item.operation === "join"
								? {
										label: operations.join.inputs[1].id,
										type: operations.join.inputs[1].type,
										optional: true,
										editor: "feed" as const,
									}
								: numberArgument("filter")),
							choices: producer ? [feedChoice(producer)] : [],
							outputChoicePrefix:
								item.operation === "join"
									? ""
									: hasNumbers
										? numberPrefix
										: undefined,
						},
					],
			defaults: [
				producer ? feedChoice(producer) : value == null ? "" : String(value),
			],
		};
		Object.assign(node, { parameters });
	}
	return immutableGraph(graph, doc.revision);
}
