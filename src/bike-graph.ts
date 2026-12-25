import {
	type GraphSnapshot,
	stepGraph,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	bikeComponents,
	bikeNumberArgument,
	takesFilter,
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
	return stepGraph(graphId, snapshot, {
		history: true,
		parameters: (step) => parameters(snapshot.steps, step),
		insertable: (step, argument) =>
			takesFilter(snapshot.steps, step.id, argument),
		literal: (text) =>
			text === "missing()"
				? { kind: "missing" }
				: { kind: "literal", value: Number(text) },
	});
}
