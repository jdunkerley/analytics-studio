import type { GraphSnapshot, WorkflowSnapshot } from "@analytics-studio/sdk";

/** Bike declarations each expose one result. References use role IDs, never names. */
export function bikeGraph(
	graphId: string,
	snapshot: WorkflowSnapshot,
): Omit<GraphSnapshot, "revision"> {
	return {
		graphId,
		capabilities: { source: true, execution: true, history: true },
		nodes: snapshot.steps.map((step) => ({
			id: step.id,
			name: step.name,
			expression: step.expression,
			outputs: [{ id: "result", type: step.result.kind }],
			inputs: (step.bindings ?? []).map((input) => ({
				id: input.argument,
				type: input.kind,
				role: input.argument === "table" ? "primary" : "parameter",
				required: true,
				binding:
					input.stepId !== undefined
						? {
								kind: "connection",
								source: { nodeId: input.stepId, portId: "result" },
							}
						: { kind: "literal", value: Number(input.literal) },
			})),
		})),
	};
}

export function bikeResults(snapshot: WorkflowSnapshot) {
	return snapshot.steps.map((step) => ({
		output: { nodeId: step.id, portId: "result" },
		preview: step.result,
	}));
}
