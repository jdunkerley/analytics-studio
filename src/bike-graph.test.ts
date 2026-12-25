import {
	graphEdges,
	stepResults,
	WorkflowSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { planBikeEdit } from "./bike-edits";
import { bikeGraph } from "./bike-graph";
import { bindings } from "./bike-project";
import { parseBikeSource } from "./bike-source";

const example = evaluateBikeTrips(200);
function snapshot(source: string): WorkflowSnapshot {
	const { steps, threshold } = parseBikeSource(source);
	return {
		source,
		logs: [],
		steps: steps.map(({ id, name, expression, references }) => ({
			id,
			name,
			expression,
			result: example.steps.find((step) => step.id === id)?.result ?? {
				kind: "scalar",
				value: 0,
			},
			bindings: bindings(
				references,
				id === "busy" && !threshold?.stepId ? threshold?.token : undefined,
			),
		})),
	};
}
it("projects stable Bike identities across rename and undo without exposing draft revisions", async () => {
	const session = new WorkflowSession(snapshot(example.source), {
		results: stepResults,
		graph: (doc) => bikeGraph("test", doc),
		planGraphEdit: (doc, commands) => planBikeEdit(doc, commands, true),
		evaluate: async (source) => snapshot(source),
		close() {},
	});
	const initial = session.readGraph();
	expect(session.readResults()?.outputs).toEqual(
		example.steps.map((step) => ({
			output: { nodeId: step.id, portId: "result" },
			preview: step.result,
		})),
	);
	if (!initial) throw Error("Expected the initial graph");
	expect(graphEdges(initial)).toHaveLength(3);
	expect(initial.nodes[2]?.inputs.map((port) => port.role)).toEqual([
		"primary",
		"parameter",
	]);
	await session.commitGraphEdit({
		graphId: "test",
		baseRevision: initial.revision,
		commands: [{ kind: "rename", nodeId: "minimum", name: "limit" }],
	});
	const changed = session.readGraph();
	if (!changed) throw Error("Expected the renamed graph");
	expect(changed.nodes[1]?.name).toBe("limit");
	expect(graphEdges(changed)).toEqual(graphEdges(initial));
	expect(changed.revision).toBeGreaterThan(initial.revision);
	session.undo();
	expect(session.readGraph()?.nodes).toEqual(initial.nodes);
	const pending = session.edit(
		example.source.replace("at_least=minimum", "at_least=0160"),
	);
	expect(session.readGraph()).toBeUndefined();
	await pending;
	expect(session.readGraph()).toBeUndefined();
	session.apply();
	expect(session.readGraph()?.nodes[2]?.inputs[1]).toMatchObject({
		id: "at_least",
		role: "parameter",
		binding: {
			kind: "literal",
			value: 160,
		},
	});
	session.close();
	expect(session.readGraph()).toBeUndefined();
});
it.each([
	["a sum of all stations", 'total = sum(stations, column="Trips")', true],
	[
		"a sum once there is a filter",
		'busy = stations.filter(column="Trips", at_least=200)\ntotal = sum(stations, column="Trips")',
		false,
	],
	[
		"a sum before a number, which has to come before the filter",
		'total = sum(stations, column="Trips")\nminimum = 200',
		false,
	],
])("offers to insert on the wire of %s: %s", (_, rest, insertable) => {
	const { nodes } = bikeGraph(
		"test",
		snapshot('stations = sample("Bike trips")\n' + rest),
	);
	const total = nodes.find((n) => n.id === "total");
	expect(!!total?.inputs[0]?.insertable).toBe(insertable);
	expect(
		nodes.flatMap((n) => n.inputs).filter((p) => p.insertable),
	).toHaveLength(insertable ? 1 : 0);
});
