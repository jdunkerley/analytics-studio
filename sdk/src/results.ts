import type { GraphSnapshot, PortRef, Preview } from "./index";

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

function copy(preview: Preview): Preview {
	if (preview.kind === "scalar")
		return Object.freeze({ kind: "scalar", value: preview.value });
	return Object.freeze({
		kind: "table",
		rowCount: preview.rowCount,
		columns: Object.freeze(
			Array.from(preview.columns, ({ id, label }) =>
				Object.freeze({ id, label }),
			),
		),
		rows: Object.freeze(
			Array.from(preview.rows, ({ id, cells }) =>
				Object.freeze({ id, cells: Object.freeze(Array.from(cells)) }),
			),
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

export function projectResults(
	graph: GraphSnapshot,
	entries: readonly OutputResult[],
): GraphResults {
	const available = new Map(
		graph.nodes.map((n) => [n.id, new Set(n.outputs.map((p) => p.id))]),
	);
	const outputs = Array.from(
		entries,
		({ output: { nodeId, portId }, preview }) => {
			if (!available.get(nodeId)?.delete(portId))
				throw Error("Unknown or duplicate result output.");
			return Object.freeze({
				output: Object.freeze({ nodeId, portId }),
				preview: copy(preview),
			});
		},
	);
	return Object.freeze({
		graphId: graph.graphId,
		revision: graph.revision,
		outputs: Object.freeze(outputs),
	});
}
