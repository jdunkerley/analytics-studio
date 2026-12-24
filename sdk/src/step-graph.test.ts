import { expect, it } from "vitest";
import { stepGraph, type WorkflowSnapshot } from "./index";

const table = {
	kind: "table",
	columns: [],
	rows: [],
	rowCount: 0,
	profiles: [],
} as const;
const snapshot: WorkflowSnapshot = {
	source: "",
	logs: [],
	steps: [
		{ id: "a", name: "orders", expression: "read()", result: table },
		{
			id: "b",
			name: "busy",
			expression: "orders.filter(200)",
			result: table,
			bindings: [
				{ argument: "table", kind: "table", stepId: "a" },
				{ argument: "at_least", kind: "scalar", literal: "200" },
			],
		},
	],
};

it("projects one result per step and keeps literals as written", () => {
	const { nodes, capabilities } = stepGraph("g", snapshot);
	expect(capabilities).toEqual({
		source: true,
		execution: true,
		history: false,
	});
	expect(nodes[1]).toMatchObject({
		id: "b",
		name: "busy",
		expression: "orders.filter(200)",
		outputs: [{ id: "result", type: "table", typeName: "" }],
		inputs: [
			{
				id: "table",
				role: "primary",
				binding: {
					kind: "connection",
					source: { nodeId: "a", portId: "result" },
				},
			},
			{
				id: "at_least",
				role: "parameter",
				binding: { kind: "literal", value: "200" },
			},
		],
	});
});
it("lets an adapter read its own literals, describe calls and offer history", () => {
	const parameters = {
		key: "filter",
		label: "Filter",
		name: "busy",
		category: "Transform",
		result: "Table",
		aliases: [],
		arguments: [],
		defaults: [],
	};
	const { nodes, capabilities } = stepGraph("g", snapshot, {
		history: true,
		literal: (text) => ({ kind: "literal", value: Number(text) }),
		parameters: (step) => (step.id === "b" ? parameters : undefined),
	});
	expect(capabilities.history).toBe(true);
	expect(nodes.map((n) => n.parameters)).toEqual([undefined, parameters]);
	expect(nodes[1]?.inputs[1]?.binding).toEqual({ kind: "literal", value: 200 });
});
