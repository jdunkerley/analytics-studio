import { bindings } from "./bike-project";
import type { parseBikeSource } from "./bike-source";

// Structural data for planning edits without executing a query.
export function bikeSteps({
	steps,
	threshold,
}: ReturnType<typeof parseBikeSource>) {
	return steps.map(
		({ id, name, expression, range, references, missingTable }) => {
			const step = {
				editableExpression: true,
				id,
				name,
				expression,
				range,
				bindings: bindings(
					references,
					id === "busy" && threshold && !threshold.stepId
						? threshold.token
						: undefined,
				).map((binding, i) => {
					const ref = references[i];
					return ref
						? { ...binding, offset: ref.from - range.from }
						: id === "busy" && threshold
							? { ...binding, offset: threshold.from - range.from }
							: binding;
				}),
			};
			if (missingTable !== undefined)
				step.bindings.unshift({
					argument: "table",
					kind: "table",
					literal: "missing()",
					offset: missingTable - range.from,
				});
			return {
				...step,
				editableValue: id === "minimum" || id === "alternate",
				result: {
					kind:
						id === "stations" || id === "busy"
							? ("table" as const)
							: ("scalar" as const),
				},
			};
		},
	);
}
export interface BikePlanDocument {
	source: string;
	steps: ReturnType<typeof bikeSteps>;
}
