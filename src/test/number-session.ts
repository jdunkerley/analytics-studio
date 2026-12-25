import {
	type ComponentDescriptor,
	discoverGraph,
	type EditPreview,
	type EditResult,
	type GraphCommand,
	type GraphEdit,
	notifySubscribers,
	type SessionCore,
	type SessionState,
	validatePlainEdit,
} from "@analytics-studio/sdk";

// A complete backend in one file, for "How to add a backend" in sdk/README.md. It holds a list
// of numbers in memory, and has no Code and no results. Only tests use it. Copy it to start
// another one.

interface Item {
	readonly id: string;
	readonly name: string;
	readonly value: string;
}
const component: ComponentDescriptor = {
	key: "number",
	label: "Number",
	name: "number",
	category: "Sources",
	aliases: ["constant"],
	result: "Whole number",
	arguments: [
		{ label: "value", choices: [], literal: true, widget: "integer" },
	],
	defaults: ["0"],
};
const capabilities = {
	code: "none",
	execution: false,
	history: true,
	createSource: true,
	configure: true,
	rename: true,
	delete: true,
} as const;

/** Apply one command, or throw the reason why not. Everything else follows from this. */
function apply(
	items: readonly Item[],
	command: GraphCommand,
	newId: () => string,
): readonly Item[] {
	const check = (item: Item) => {
		if (!/^\w+$/.test(item.name)) throw Error("Use letters and digits.");
		if (items.some((i) => i.name === item.name && i.id !== item.id))
			throw Error("Choose a unique name.");
		if (!/^\d+$/.test(item.value)) throw Error("Enter a whole number.");
		return item;
	};
	const change = (id: string, next: Partial<Item>) => {
		if (!items.some((i) => i.id === id)) throw Error("Unknown card.");
		return items.map((i) => (i.id === id ? check({ ...i, ...next }) : i));
	};
	switch (command.kind) {
		case "create": {
			const { name, values } = command;
			return [...items, check({ id: newId(), name, value: values[0] ?? "" })];
		}
		case "configure":
			return change(command.nodeId, { value: command.values[0] ?? "" });
		case "rename":
			return change(command.nodeId, { name: command.name });
		case "delete":
			for (const id of command.nodeIds) change(id, {});
			return items.filter((i) => !command.nodeIds.includes(i.id));
		default:
			throw Error("Not available here.");
	}
}

/** The IDs of what differs. New ones come first, because a call takes the first one for the
 * card that it created. */
function changes(before: readonly Item[], after: readonly Item[]) {
	const find = (items: readonly Item[], { id }: Item) =>
		items.find((i) => i.id === id);
	const created = after.filter((i) => !find(before, i));
	const changed = after.filter((i) => {
		const old = find(before, i);
		return old && (old.name !== i.name || old.value !== i.value);
	});
	const removed = before.filter((i) => !find(after, i));
	return [...created, ...changed, ...removed].map((i) => i.id);
}

/** Use a new graph ID for each session, because revisions start again. */
export function numberSession(graphId: string): SessionCore {
	let items: readonly Item[] = [];
	let next = 1;
	const past: (readonly Item[])[] = [];
	const future: (readonly Item[])[] = [];
	const listeners = new Set<() => void>();
	const project = (
		revision: number,
		connection: SessionState["connection"],
	): SessionState => ({
		graph: {
			graphId,
			revision,
			capabilities: { source: false, execution: false, history: true },
			nodes: items.map(({ id, name, value }) => ({
				id,
				name,
				label: component.label,
				// With `parameters` the card has a field for each argument.
				parameters: { ...component, name, defaults: [value] },
				inputs: [],
				outputs: [{ id: "result", type: "number" }],
			})),
		},
		capabilities,
		logs: [],
		connection,
		history: {
			position: past.length,
			canUndo: past.length > 0,
			canRedo: future.length > 0,
		},
	});
	// `read` returns this object until something changes.
	let state = project(0, "open");
	const conflict = () => ({
		status: "conflict" as const,
		revision: state.graph.revision,
	});
	/** Replace the whole state, and announce it once. */
	function land(
		change: readonly Item[],
		description: string,
		affected: readonly string[] = [],
	): EditResult {
		items = change;
		const revision = state.graph.revision + 1;
		state = project(revision, "open");
		notifySubscribers(listeners);
		return { status: "committed", revision, description, affected };
	}
	/** Check a whole edit. `commit` calls it too, so it refuses whatever `preview` refuses. */
	function plan(edit: GraphEdit) {
		const { graph, connection } = state;
		if (
			connection !== "open" ||
			edit.graphId !== graphId ||
			edit.baseRevision !== graph.revision
		)
			return conflict();
		try {
			validatePlainEdit(edit);
			let id = next;
			const planned = edit.commands.reduce(
				(done, command) => apply(done, command, () => `n${id++}`),
				items,
			);
			const affected = changes(items, planned);
			if (!affected.length) return { status: "unchanged" as const };
			return { status: "ready" as const, planned, affected, next: id };
		} catch (error) {
			const message = error instanceof Error ? error.message : "Not possible.";
			return { status: "rejected" as const, message };
		}
	}
	function preview(edit: GraphEdit): EditPreview {
		const planned = plan(edit);
		if (planned.status !== "ready") return planned;
		const { affected } = planned;
		return { status: "ready", description: "Edit numbers", affected };
	}
	async function restore(from: typeof past, to: typeof past, action: string) {
		if (state.connection !== "open") return conflict();
		const target = from.pop();
		if (!target) return { status: "unchanged" as const };
		to.push(items);
		return land(target, action);
	}
	return {
		read: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async discover(request) {
			if (state.connection !== "open") return { kind: "conflict" };
			return discoverGraph(
				state.graph,
				request,
				{ previewGraphEdit: preview },
				({ kind }) => (kind === "source" ? [component] : []),
				capabilities,
			);
		},
		preview: async (edit) => preview(edit),
		async commit(edit) {
			const planned = plan(edit);
			if (planned.status !== "ready") return planned;
			past.push(items);
			future.length = 0;
			next = planned.next;
			return land(planned.planned, "Edit numbers", planned.affected);
		},
		undo: () => restore(past, future, "undo"),
		redo: () => restore(future, past, "redo"),
		close() {
			if (state.connection === "closed") return;
			listeners.clear();
			state = { ...state, connection: "closed" };
		},
	};
}
