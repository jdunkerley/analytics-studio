import {
	type GraphInput,
	type GraphNode,
	resultFor,
	type SessionState,
} from "@analytics-studio/sdk";
import type { CanvasNode } from "./workflow-canvas";

type Named = Pick<GraphNode, "id" | "name">;
/** The step that feeds an input. None if the backend names one that it does not list. */
export const inputSource = (
	{ binding }: GraphInput,
	nodes: readonly Named[],
) =>
	binding.kind === "connection"
		? nodes.find((n) => n.id === binding.source.nodeId)
		: undefined;
/** What feeds an input, in words. */
export function inputText(input: GraphInput, nodes: readonly Named[]) {
	const { binding } = input;
	switch (binding.kind) {
		case "connection":
			return inputSource(input, nodes)?.name ?? "Missing";
		case "literal":
			return String(binding.value);
		case "missing":
			return "Missing";
		default:
			return "Unbound";
	}
}
/** A node without an expression. The card shows its inputs as buttons, because there is no
 * code to show them in. */
function graphCard(node: GraphNode): CanvasNode {
	const { id, name, label, inputs, outputs, parameters } = node;
	return {
		id,
		name,
		label,
		kind: outputs[0]?.type === "table" ? "table" : "scalar",
		bindings: inputs.flatMap(({ id, role, binding }) =>
			binding.kind === "connection"
				? {
						argument: id,
						kind: role === "parameter" ? "scalar" : "table",
						stepId: binding.source.nodeId,
					}
				: [],
		),
		// The card has a field for a required value, which needs no button beside it.
		inputs: inputs.filter(
			({ id, required, binding }) =>
				!required ||
				binding.kind !== "literal" ||
				!parameters?.arguments.some((a) => a.label === id),
		),
	};
}
/** What the canvas and the Inspector show of a session, on every project. A step whose
 * result is missing, malformed or for another revision has no `preview`. */
export function sessionCards({
	graph,
	document,
	results,
	diagnostics = [],
}: Pick<
	SessionState,
	"graph" | "document" | "results" | "diagnostics"
>): readonly CanvasNode[] {
	if (!document) return graph.nodes.map(graphCard);
	const outputs = new Map(graph.nodes.map((n) => [n.id, n.outputs]));
	return document.steps.map((source) => {
		const { id, name, bindings, result } = source;
		// A card shows one result, so a step with several outputs shows none.
		const [output, ...others] = outputs.get(id) ?? [];
		const preview =
			output && !others.length
				? resultFor(graph, results, { nodeId: id, portId: output.id })
				: undefined;
		const reasons = diagnostics.filter((d) => d.nodeId === id);
		return {
			id,
			name,
			bindings,
			kind: result.kind,
			source,
			...(preview?.kind === result.kind && { preview }),
			...(reasons.length && {
				diagnostic: reasons.map((d) => d.message).join("\n"),
			}),
		};
	});
}
