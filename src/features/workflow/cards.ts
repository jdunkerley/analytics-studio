import { resultFor, type SessionState, type Step } from "@analytics-studio/sdk";
import type { CanvasNode } from "./workflow-canvas";

/** A step of the confirmed document, with its result or the reason why it has none. */
export type DocumentCard = CanvasNode & { readonly source: Step };

/** What the canvas and the Inspector show of a document, on every project. A step whose
 * result is missing, malformed or for another revision has no `preview`. */
export function documentCards({
	graph,
	document,
	results,
	diagnostics = [],
}: Pick<
	SessionState,
	"graph" | "document" | "results" | "diagnostics"
>): readonly DocumentCard[] {
	const outputs = new Map(graph.nodes.map((n) => [n.id, n.outputs]));
	return (document?.steps ?? []).map((source) => {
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
