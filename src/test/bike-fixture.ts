import {
	stepResults,
	WorkflowSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { vi } from "vitest";
import { bikeCapabilities } from "@/bike-capabilities";
import { planBikeEdit } from "@/bike-edits";
import { bikeGraph } from "@/bike-graph";
import {
	bikeComponents,
	bikeOperations,
	describeBikeComponents,
} from "@/bike-operations";
import { parseBikeSource } from "@/bike-source";
import { bikeSteps } from "@/bike-steps";

const sample = evaluateBikeTrips(200);

/** Parse real Bike source without DuckDB. Tables show the sample and totals are zero. */
export function bikeSnapshot(source: string): WorkflowSnapshot {
	const table = sample.steps[0]?.result;
	if (!table) throw Error("Missing sample table");
	return {
		source,
		logs: ["Parsed " + source.length + " characters."],
		steps: bikeSteps(parseBikeSource(source)).map((step) => ({
			...step,
			replacements: step.id === "busy" ? ["stations"] : undefined,
			insert:
				step.id === "total" && step.bindings[0]?.stepId === "stations"
					? {
							argument: "table",
							label: "Insert filter",
							defaultValue: "200",
							component: bikeComponents.Filter,
						}
					: undefined,
			result:
				step.result.kind === "table"
					? table
					: { kind: "scalar", value: Number(step.expression) || 0 },
		})),
	};
}

/** The real Bike planner and engine, with an evaluator that tests can pause. */
export function bikeEngine(source = sample.source) {
	let gate: Promise<void> | undefined;
	const evaluate = vi.fn(async (text: string) => {
		const wait = gate;
		gate = undefined;
		await wait;
		return bikeSnapshot(text);
	});
	const close = vi.fn();
	const engine = new WorkflowSession(bikeSnapshot(source), {
		graph: (snapshot) => bikeGraph("bike", snapshot),
		results: stepResults,
		capabilities: (snapshot) => bikeCapabilities(snapshot, true),
		components: (snapshot, context) =>
			describeBikeComponents(snapshot, context, true),
		planGraphEdit: (snapshot, commands) =>
			planBikeEdit(snapshot, commands, true),
		operations: bikeOperations,
		// Wires use graph commands. The canvas only asks whether these exist.
		planConnection() {
			throw Error("Legacy path");
		},
		patch: (text) => text,
		evaluate,
		close,
	});
	/** Pause the next evaluation until it is released or failed. */
	function hold() {
		let release!: () => void;
		let fail!: (error: Error) => void;
		gate = new Promise<void>((resolve, reject) => {
			release = resolve;
			fail = reject;
		});
		return { release, fail: () => fail(Error("Query failed.")) };
	}
	return { engine, evaluate, close, hold };
}
