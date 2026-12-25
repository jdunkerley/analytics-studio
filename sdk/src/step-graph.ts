import type { GraphBinding, GraphNode, GraphSnapshot } from "./graph";
import type { Step, WorkflowSnapshot } from "./index";

/** Project steps that each expose a single output called result. The first table input
 * continues the stream. Adapters supply only what depends on their syntax. */
export function stepGraph(
	graphId: string,
	snapshot: WorkflowSnapshot,
	options: {
		readonly history?: boolean;
		readonly literal?: (text: string) => GraphBinding;
		readonly parameters?: (step: Step) => GraphNode["parameters"];
		/** Whether a step fits on the connection of this argument. */
		readonly insertable?: (step: Step, argument: string) => boolean;
	} = {},
): Omit<GraphSnapshot, "revision"> {
	const {
		history = false,
		literal = (value): GraphBinding => ({ kind: "literal", value }),
		parameters,
		insertable,
	} = options;
	return {
		graphId,
		capabilities: { source: true, execution: true, history },
		nodes: snapshot.steps.map((step) => {
			const primary = step.bindings?.find((b) => b.kind === "table");
			return {
				id: step.id,
				name: step.name,
				expression: step.expression,
				parameters: parameters?.(step),
				outputs: [{ id: "result", type: step.result.kind, typeName: "" }],
				inputs: (step.bindings ?? []).map((input) => ({
					id: input.argument,
					type: input.kind,
					role:
						input.kind === "scalar"
							? "parameter"
							: input === primary
								? "primary"
								: "secondary",
					required: true,
					...(insertable?.(step, input.argument) && { insertable: true }),
					binding:
						input.stepId !== undefined
							? {
									kind: "connection",
									source: { nodeId: input.stepId, portId: "result" },
								}
							: literal(input.literal),
				})),
			};
		}),
	};
}
