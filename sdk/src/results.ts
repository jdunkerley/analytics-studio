import type {
	GraphSnapshot,
	PortRef,
	Preview,
	WorkflowSnapshot,
} from "./index";

export interface OutputResult {
	readonly output: PortRef;
	readonly preview: Preview;
}
export interface GraphResults {
	readonly graphId: string;
	readonly revision: number;
	readonly outputs: readonly OutputResult[];
}
export interface GraphExecution {
	readResults(): GraphResults | undefined;
}

/** A delayed response can only decorate the graph that produced it. */
export function resultFor(
	graph: GraphSnapshot,
	results: GraphResults | undefined,
	output: PortRef,
): Preview | undefined {
	if (
		!graph.capabilities.execution ||
		results?.graphId !== graph.graphId ||
		results.revision !== graph.revision
	)
		return;
	return results.outputs.find(
		(entry) =>
			entry.output.nodeId === output.nodeId &&
			entry.output.portId === output.portId,
	)?.preview;
}

function scalar(value: unknown) {
	return typeof value === "string" || Number.isFinite(value);
}
function count(value: number) {
	return Number.isSafeInteger(value) && value >= 0;
}
function valid(preview: Preview) {
	if (preview.kind === "scalar") return scalar(preview.value);
	const { rowCount, columns, rows, profiles } = preview;
	return (
		count(rowCount) &&
		new Set(columns.map((column) => column.id)).size === columns.length &&
		new Set(rows.map((row) => row.id)).size === rows.length &&
		rows.length <= rowCount &&
		profiles.length === columns.length &&
		columns.every(
			({ id, label }) => typeof id === "string" && typeof label === "string",
		) &&
		rows.every(
			({ id, cells }) =>
				typeof id === "string" &&
				cells.length === columns.length &&
				cells.every((cell) => cell === null || scalar(cell)),
		) &&
		profiles.every(
			({ missing, distinct, minimum, maximum, mean }) =>
				count(missing) &&
				count(distinct) &&
				missing <= rowCount &&
				distinct <= rowCount - missing &&
				[minimum, maximum, mean].every((n) => n === null || Number.isFinite(n)),
		)
	);
}
function copy(preview: Preview): Preview {
	if (preview.kind === "scalar")
		return Object.freeze({ kind: "scalar", value: preview.value });
	if (
		preview.kind !== "table" ||
		!Array.isArray(preview.columns) ||
		!Array.isArray(preview.rows) ||
		!Array.isArray(preview.profiles)
	)
		throw Error("Invalid result preview.");
	return Object.freeze({
		kind: "table",
		rowCount: preview.rowCount,
		columns: Object.freeze(
			Array.from(preview.columns, ({ id, label }) =>
				Object.freeze({ id, label }),
			),
		),
		rows: Object.freeze(
			Array.from(preview.rows, ({ id, cells }) => {
				if (!Array.isArray(cells)) throw Error("Invalid result cells.");
				return Object.freeze({ id, cells: Object.freeze(Array.from(cells)) });
			}),
		),
		profiles: Object.freeze(
			Array.from(
				preview.profiles,
				({ missing, distinct, minimum, maximum, mean }) =>
					Object.freeze({ missing, distinct, minimum, maximum, mean }),
			),
		),
	});
}

/** Results embedded in steps that each expose a single output called result. */
export function stepResults(snapshot: WorkflowSnapshot): OutputResult[] {
	return snapshot.steps
		.filter((step) => !step.blocked)
		.map((step) => ({
			output: { nodeId: step.id, portId: "result" },
			preview: step.result,
		}));
}

export function projectResults(
	graph: GraphSnapshot,
	entries: readonly OutputResult[],
): GraphResults {
	if (!Array.isArray(entries)) throw Error("Invalid result batch.");
	const available = new Map(
		graph.nodes.map((n) => [n.id, new Set(n.outputs.map((p) => p.id))]),
	);
	const outputs = Array.from(
		entries,
		({ output: { nodeId, portId }, preview }) => {
			if (!available.get(nodeId)?.delete(portId))
				throw Error("Unknown or duplicate result output.");
			const detached = copy(preview);
			if (!valid(detached)) throw Error("Invalid result preview.");
			return Object.freeze({
				output: Object.freeze({ nodeId, portId }),
				preview: detached,
			});
		},
	);
	return Object.freeze({
		graphId: graph.graphId,
		revision: graph.revision,
		outputs: Object.freeze(outputs),
	});
}

/** Results embedded in a snapshot, or nothing if any of them is malformed. */
export function snapshotResults(
	graph: GraphSnapshot,
	snapshot: WorkflowSnapshot,
): GraphResults | undefined {
	try {
		return projectResults(graph, stepResults(snapshot));
	} catch {
		// Cards explain that a result is unavailable. The document stays readable.
	}
}
