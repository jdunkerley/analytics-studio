import type { GraphSnapshot, WorkflowSnapshot } from "@analytics-studio/sdk";
import {
	bikeComponents,
	bikeNumberArgument,
	thresholdArgument,
} from "./bike-operations";

function parameters(
	steps: WorkflowSnapshot["steps"],
	step: WorkflowSnapshot["steps"][number],
) {
	if (step.editableValue)
		return {
			...bikeComponents.Number,
			label: "Number",
			name: step.name,
			arguments: [bikeNumberArgument],
			defaults: [step.expression],
		};
	const threshold = step.bindings?.find((b) => b.argument === "at_least");
	if (step.id !== "busy" || !threshold) return;
	const value =
		threshold.literal ?? steps.find((s) => s.id === threshold.stepId)?.name;
	if (value === undefined) return;
	const numbers = steps
		.slice(0, steps.indexOf(step))
		.filter((s) => s.editableValue);
	return {
		...bikeComponents.Filter,
		label: "Filter",
		name: step.name,
		arguments: [
			{
				...thresholdArgument(numbers.map((n) => n.name)),
				portId: threshold.argument,
			},
		],
		defaults: [value],
	};
}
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
			parameters: parameters(snapshot.steps, step),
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
						: input.literal === "missing()"
							? { kind: "missing" }
							: { kind: "literal", value: Number(input.literal) },
			})),
		})),
	};
}

export function bikeResults(snapshot: WorkflowSnapshot) {
	return snapshot.steps
		.filter((s) => !s.blocked)
		.map((step) => ({
			output: { nodeId: step.id, portId: "result" },
			preview: step.result,
		}));
}
