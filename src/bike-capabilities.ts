import type {
	SessionCapabilities,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { bikeOperations } from "./bike-operations";

/** Bike has a fixed number of slots. Its canvas picker also lists steps that extend a card. */
export function bikeCapabilities(
	snapshot: WorkflowSnapshot,
	numeric: boolean,
): SessionCapabilities {
	const more = bikeOperations(snapshot).some((op) => numeric || !op.producer);
	return {
		code: "draft",
		execution: true,
		history: true,
		createSource: more || { unavailable: "No more compatible operations" },
		append: true,
		configure: true,
		rename: true,
		setExpression: true,
		connect: true,
		insert: true,
		bypass: true,
		delete: true,
	};
}
