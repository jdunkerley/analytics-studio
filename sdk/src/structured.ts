import {
	type ComponentContext,
	type ComponentDescriptor,
	type DiscoveryRequest,
	discoverGraph,
	type GraphDiscovery,
} from "./discovery";
import {
	type EditPreview,
	type EditResult,
	type GraphCommand,
	type GraphEdit,
	type GraphEditor,
	validatePlainEdit,
} from "./edits";
import type { GraphSnapshot, PortRef } from "./graph";
import {
	type Document,
	feedChoice,
	type Item,
	numberArgument,
	type Operation,
	openDocument,
	operation,
	operations,
	project,
	type Slot,
	validNumber,
} from "./structured-document";
import { notifySubscribers } from "./subscribers";

function find(doc: Document, id: string) {
	const node = doc.items.find((item) => item.id === id);
	if (!node) throw Error("Unknown step.");
	return node;
}
function output(doc: Document, ref: PortRef) {
	if (ref.portId !== "result") throw Error("Unknown output.");
	return find(doc, ref.nodeId).id;
}
function connected(value: Slot | undefined): value is string {
	return typeof value === "string" && value !== "missing()";
}
function slot(doc: Document, ref: PortRef) {
	const node = find(doc, ref.nodeId);
	const index = operations[node.operation].inputs.findIndex(
		(port) => port.id === ref.portId,
	);
	if (index < 0) throw Error("Unknown input.");
	return {
		get value() {
			return node.values[index] ?? null;
		},
		set value(next: Slot) {
			node.values[index] = next;
		},
	};
}
function suggest(doc: Document, key: Operation) {
	let name = key as string;
	for (let i = 2; doc.items.some((item) => item.name === name); i++)
		name = key + i;
	return name;
}
function components(
	doc: Document,
	context: ComponentContext,
): ComponentDescriptor[] {
	const keys: Operation[] = [];
	if (context.kind === "source") keys.push("table", "number");
	else if (context.kind === "append") {
		if (
			operations[find(doc, output(doc, context.producer)).operation].type ===
			"table"
		)
			keys.push("filter", "join");
	} else {
		const id = slot(doc, context.target).value;
		if (connected(id) && operations[find(doc, id).operation].type === "table")
			keys.push("filter", "join");
	}
	return keys.map((key) => descriptor(doc, key));
}
function descriptor(doc: Document, key: Operation): ComponentDescriptor {
	const args =
		key === "number" || key === "filter" ? [numberArgument(key)] : [];
	return {
		key,
		label: operations[key].label,
		name: suggest(doc, key),
		category: key === "number" || key === "table" ? "Sources" : "Transform",
		result: operations[key].type,
		aliases: [],
		arguments: args,
		defaults: args.map(() => (key === "filter" ? "" : "0")),
	};
}
function add(
	doc: Document,
	cmd: Extract<GraphCommand, { kind: "create" | "insert" }>,
) {
	if (doc.next === Number.MAX_SAFE_INTEGER)
		throw Error("Node ID limit reached.");
	const key = operation(cmd.operationId);
	// Discovery filters by the published input type. Here an earlier
	// command may have left a temporary mismatch that a later one repairs.
	const choice = descriptor(doc, key);
	const target = cmd.kind === "insert" ? slot(doc, cmd.target) : undefined;
	const parent =
		cmd.kind === "create" && cmd.producer
			? output(doc, cmd.producer)
			: target?.value;
	const transform = key === "filter" || key === "join";
	if (
		transform !== connected(parent) ||
		(target && !transform) ||
		cmd.values.length !== choice.arguments.length
	)
		throw Error("Component unavailable or invalid arguments.");
	const values: Slot[] = [];
	if (connected(parent)) values.push(parent);
	if (key === "join") values.push(null);
	for (const value of cmd.values) {
		if (key === "filter" && !value.trim()) {
			values.push(null);
			continue;
		}
		const n = Number(value);
		if (!value.trim() || !validNumber(n)) throw Error("Enter a finite number.");
		values.push(n);
	}
	const id = "n" + doc.next++;
	doc.items.push({
		id,
		name: cmd.kind === "create" ? cmd.name : choice.name,
		operation: key,
		values,
	});
	if (target) target.value = id;
}
function detach(doc: Document, item: Item) {
	if (item.operation !== "filter")
		throw Error("Only a filter can be bypassed or moved.");
	const parent = item.values[0];
	if (!connected(parent)) throw Error("Connect the filter first.");
	for (const node of doc.items)
		node.values = node.values.map((v) => (v === item.id ? parent : v));
}
function apply(doc: Document, cmd: GraphCommand) {
	switch (cmd.kind) {
		case "rename":
			find(doc, cmd.nodeId).name = cmd.name;
			break;
		case "create":
		case "insert":
			add(doc, cmd);
			break;
		case "configure": {
			const node = find(doc, cmd.nodeId);
			const value = cmd.values[0];
			if (
				node.operation === "table" ||
				cmd.operationId !== node.operation ||
				cmd.values.length !== 1 ||
				typeof value !== "string"
			)
				throw Error("Expected one card input.");
			if (node.operation === "number") {
				const number = Number(value);
				if (!value.trim() || !validNumber(number))
					throw Error("Enter a finite number other than negative zero.");
				return apply(doc, {
					kind: "setValue",
					nodeId: node.id,
					value: number,
				});
			}
			const type = operations[node.operation].inputs[1].type;
			const producer = doc.items.find(
				(n) => operations[n.operation].type === type && feedChoice(n) === value,
			);
			if (!value) node.values[1] = null;
			else if (producer) node.values[1] = producer.id;
			else if (type === "number" && value.trim() && validNumber(Number(value)))
				node.values[1] = Number(value);
			else throw Error("Choose a compatible input.");
			break;
		}
		case "setValue": {
			const node = find(doc, cmd.nodeId);
			if (node.operation !== "number" || !validNumber(cmd.value))
				throw Error("Only a Number accepts a numeric value.");
			node.values[0] = cmd.value;
			break;
		}
		case "setInput": {
			const target = slot(doc, cmd.target);
			const b = cmd.binding;
			if (b.kind === "unbound") target.value = null;
			else if (b.kind === "connection") target.value = output(doc, b.source);
			else if (b.kind === "literal" && validNumber(b.value))
				target.value = b.value;
			else
				throw Error(
					"Use a connection, a numeric literal or an empty optional input.",
				);
			break;
		}
		case "swapInputs": {
			const a = slot(doc, cmd.first),
				b = slot(doc, cmd.second);
			[a.value, b.value] = [b.value, a.value];
			break;
		}
		case "delete":
		case "bypass": {
			const ids = new Set(cmd.nodeIds);
			for (const id of ids) {
				const node = find(doc, id);
				if (cmd.kind === "bypass") detach(doc, node);
			}
			doc.items = doc.items.filter((item) => !ids.has(item.id));
			if (cmd.kind === "delete")
				for (const item of doc.items) {
					item.values = item.values.map((value, index) =>
						typeof value === "string" && ids.has(value)
							? operations[item.operation].inputs[index]?.required
								? "missing()"
								: null
							: value,
					);
				}
			break;
		}
		case "move": {
			const node = find(doc, cmd.nodeId);
			if (node.id === cmd.target.nodeId)
				throw Error("Cannot move a step onto itself.");
			const target = slot(doc, cmd.target);

			if (!connected(target.value))
				throw Error("Choose a connected table input.");
			detach(doc, node);
			node.values[0] = target.value;
			target.value = node.id;
			break;
		}
		default:
			throw Error("Code expressions are unavailable.");
	}
}

/** What the menu of a card can offer. */
export const structuredActions = {
	bypass: true,
	move: true,
	delete: true,
} as const;

export class StructuredGraph implements GraphEditor, GraphDiscovery {
	private graph: GraphSnapshot;
	private past: Item[][] = [];
	private future: Item[][] = [];
	private listeners = new Set<() => void>();
	private published: ReturnType<StructuredGraph["view"]>;
	private waiting: ReturnType<StructuredGraph["view"]>[] = [];
	private announcing = false;
	private constructor(private doc: Document) {
		this.graph = project(doc);
		this.published = this.view();
	}
	static create(graphId: string) {
		return new StructuredGraph({ graphId, revision: 0, next: 1, items: [] });
	}
	static open(text: string) {
		return new StructuredGraph(openDocument(text));
	}
	save() {
		return JSON.stringify({ format: "structured-1", ...this.doc });
	}
	/** While subscribers hear about a revision, this graph, `historyPosition`, `canUndo` and
	 * `canRedo` stay at it. `save()`, discovery, preview, commit and the graph that undo and
	 * redo return use the latest revision, which a subscriber may already have moved on. */
	readGraph = () => this.published.graph;
	/** Called once for each committed edit, undo or redo, before the action returns.
	 * An edit made by a subscriber applies at once. It is announced once the others have
	 * heard this one, which is after its call returns but before its promise resolves. */
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	discover(request: DiscoveryRequest) {
		if (
			request.graphId !== this.doc.graphId ||
			request.revision !== this.doc.revision
		)
			return { kind: "conflict" as const };
		if (!this.canAdvance)
			return {
				kind: "unavailable" as const,
				message: "Revision limit reached.",
			};
		if (
			// Only these add a step.
			["source", "append", "insert"].includes(request.context.kind) &&
			this.doc.next === Number.MAX_SAFE_INTEGER
		)
			return {
				kind: "unavailable" as const,
				message: "Node ID limit reached.",
			};
		const { context } = request;
		const result = discoverGraph(
			this.graph,
			request,
			this,
			(context) => components(this.doc, context),
			structuredActions,
		);
		if (
			result.kind === "actions" &&
			context.kind === "actions" &&
			find(this.doc, context.nodeId).operation !== "filter"
		)
			// Every place would be refused for the reason that Bypass already gives.
			return {
				...result,
				choices: result.choices.filter((c) => c.command.kind !== "move"),
			};
		if (result.kind !== "targets") return result;
		return {
			...result,
			// The commands have no source text to show, so name the input instead.
			choices: result.choices.map((choice) =>
				choice.preview.status === "ready"
					? {
							...choice,
							preview: { ...choice.preview, description: choice.name },
						}
					: choice,
			),
		};
	}
	private view() {
		const { graph, canAdvance, past, future } = this;
		return {
			graph,
			position: past.length,
			canUndo: canAdvance && !!past.length,
			canRedo: canAdvance && !!future.length,
		};
	}
	private publish() {
		this.waiting.push(this.view());
		if (this.announcing) return;
		this.announcing = true;
		try {
			for (let next = this.waiting.shift(); next; next = this.waiting.shift()) {
				this.published = next;
				notifySubscribers(this.listeners);
			}
		} finally {
			this.announcing = false;
		}
	}
	private plan(edit: GraphEdit, mode: "preview" | "snapshot") {
		const { revision, graphId, items } = this.doc;
		if (edit.graphId !== graphId || edit.baseRevision !== revision)
			return { status: "conflict" as const, revision };
		try {
			validatePlainEdit(edit);
			if (!this.canAdvance) throw Error("Revision limit reached.");
			const candidate: Document = {
				...this.doc,
				revision: revision + 1,
				items: items.map((i) => ({ ...i, values: [...i.values] })),
			};
			for (const command of edit.commands) apply(candidate, command);
			const graph = project(candidate, mode);
			const before = new Map(items.map((i) => [i.id, JSON.stringify(i)]));
			const after = new Map(
				candidate.items.map((i) => [i.id, JSON.stringify(i)]),
			);
			const affected = [...new Set([...before.keys(), ...after.keys()])].filter(
				(id) => before.get(id) !== after.get(id),
			);
			if (!affected.length) return { status: "unchanged" as const };
			const description = edit.commands.map((cmd) => cmd.kind).join(" · ");
			return {
				status: "ready" as const,
				candidate,
				graph,
				description,
				affected,
			};
		} catch (error) {
			return {
				status: "rejected" as const,
				message: error instanceof Error ? error.message : "Invalid graph edit.",
			};
		}
	}
	previewGraphEdit(edit: GraphEdit): EditPreview {
		const plan = this.plan(edit, "preview");
		return plan.status === "ready"
			? {
					status: "ready",
					description: plan.description,
					affected: plan.affected,
				}
			: plan;
	}
	async commitGraphEdit(edit: GraphEdit): Promise<EditResult> {
		const plan = this.plan(edit, "snapshot");
		if (plan.status !== "ready") return plan;
		this.past.push(this.doc.items);
		this.future = [];
		this.doc = plan.candidate;
		this.graph = plan.graph;
		this.publish();
		return {
			status: "committed",
			revision: plan.graph.revision,
			description: plan.description,
			affected: plan.affected,
		};
	}
	private get canAdvance() {
		return this.doc.revision < Number.MAX_SAFE_INTEGER;
	}
	get historyPosition() {
		return this.published.position;
	}
	get canUndo() {
		return this.published.canUndo;
	}
	get canRedo() {
		return this.published.canRedo;
	}
	/** Returns the restored graph, or nothing when there is no step to take. */
	undo() {
		return this.restore(this.past, this.future);
	}
	redo() {
		return this.restore(this.future, this.past);
	}
	private restore(from: Item[][], to: Item[][]) {
		const items = from.at(-1);
		if (!items || !this.canAdvance) return;
		const next = { ...this.doc, revision: this.doc.revision + 1, items };
		const graph = project(next);
		from.pop();
		to.push(this.doc.items);
		this.doc = next;
		this.graph = graph;
		this.publish();
		return graph;
	}
}
