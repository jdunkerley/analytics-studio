import type {
	Availability,
	SessionCapabilities,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { bikeOperations } from "./bike-operations";

/** Bike has a fixed number of slots. Its canvas picker also lists steps that extend a card. */
export function bikeCapabilities(
	snapshot: WorkflowSnapshot,
	numeric: boolean,
): SessionCapabilities {
	const transform: Availability = numeric || {
		unavailable: "Sum and Filter require a numeric Trips column.",
	};
	const more = bikeOperations(snapshot).some((op) => numeric || !op.producer);
	return {
		code: "draft",
		execution: true,
		history: true,
		createSource: more || { unavailable: "No more compatible operations" },
		append: transform,
		configure: true,
		rename: true,
		setExpression: true,
		connect: true,
		insert: transform,
		bypass: true,
		delete: true,
	};
}
