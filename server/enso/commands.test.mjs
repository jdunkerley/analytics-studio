import assert from "node:assert/strict";
import test from "node:test";
import * as adapter from "./commands.mjs";
import { methods } from "./discovery.mjs";

const type = "Standard.Table.Table.Table";
const producer = { nodeId: "trips", portId: "result" };
const graph = {
	graphId: "project",
	revision: 3,
	nodes: [{ id: "trips", name: "trips", outputs: [{ id: "result", type }] }],
};
const suggestion = {
	module: "Standard.Table.Table",
	type: "method",
	selfType: type,
	name: "take",
	returnType: type,
	arguments: [
		{
			name: "range",
			reprType: "Standard.Base.Data.Numbers.Integer",
			hasDefault: true,
			defaultValue: "First",
		},
	],
};
const session = {
	types: new Map([["trips", [type]]]),
	snapshot: { entries: [{ suggestion }] },
};
const command = {
	kind: "create",
	operationId: methods(session.snapshot, {
		receivers: [type],
		modules: [suggestion.module],
	})[0].key,
	name: "first",
	producer,
	values: ["2"],
};
const edit = { graphId: "project", baseRevision: 3, commands: [command] };
test("validates SDK create against current runtime methods and refuses arbitrary commands", () => {
	const check = (overrides) =>
		adapter.plan(session, graph, {
			...edit,
			commands: [{ ...command, ...overrides }],
		});
	assert.equal(check({}).status, "ready");
	assert.equal(check({ values: [""] }).status, "ready");
	for (const invalid of [
		{ name: "trips" },
		{ name: "foo\nbar" },
		{ kind: "setExpression" },
		{ values: ["1 + 1"] },
		{ operationId: "other" },
		{ producer: { ...producer, portId: "bad" } },
	])
		assert.equal(check(invalid).status, "rejected");
	assert.equal(
		adapter.plan(session, graph, { ...edit, baseRevision: 2 }).status,
		"conflict",
	);
	assert.equal(
		adapter.plan(session, graph, { ...edit, commands: [command, command] })
			.status,
		"rejected",
	);
	assert.equal(
		adapter.plan({ ...session, snapshot: { entries: [] } }, graph, edit).status,
		"rejected",
	);
});
