import assert from "node:assert/strict";
import test from "node:test";
import * as adapter from "./commands.mjs";
import { discoverMethods, methods } from "./discovery.mjs";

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
test("source discovery and free-form writes require the server's editing capabilities", () => {
	const live = {
		...session,
		snapshot: {
			entries: [
				{
					suggestion: {
						...suggestion,
						name: "new",
						isStatic: true,
						arguments: [
							{
								name: "columns",
								reprType:
									"Standard.Base.Data.Vector.Vector Standard.Base.Data.Vector.Vector | Standard.Table.Column.Column",
							},
						],
					},
				},
			],
		},
	};
	const editable = {
		...graph,
		imports: ["Standard.Table", "Standard.Table.Table"],
		capabilities: {
			createSource: true,
			rename: true,
			setExpression: true,
			editSource: true,
		},
	};
	const query = { ...graph, context: { kind: "source" } };
	const result = discoverMethods(live, editable, query);
	assert.equal(
		discoverMethods(live, { ...editable, imports: [] }, query).components
			.length,
		0,
	);
	assert.equal(result.kind, "components");
	assert.deepEqual(
		result.components.map((d) => d.label),
		["Table.new"],
	);
	const create = {
		kind: "create",
		operationId: result.components[0].key,
		name: "extra",
		values: ['[["x",[1,2]]]'],
	};
	for (const change of [
		create,
		{ kind: "rename", nodeId: "trips", name: "rides" },
		{ kind: "setExpression", nodeId: "trips", expression: "Table.new []" },
		{ kind: "setSource", source: "main = 1" },
	]) {
		const request = { ...edit, commands: [change] };
		assert.equal(adapter.plan(live, graph, request).status, "rejected");
		assert.equal(adapter.plan(live, editable, request).status, "ready");
		assert.equal(
			adapter.plan(live, editable, { ...request, baseRevision: 1 }).status,
			"conflict",
		);
	}
	assert.equal(
		adapter.plan(session, editable, { ...edit, commands: [create] }).status,
		"rejected",
	);
	live.snapshot.entries[0].suggestion.arguments[0].reprType =
		"Standard.Base.Data.Text.Text";
	const incompatible = discoverMethods(live, editable, query).components[0];
	assert.equal(
		adapter.plan(live, editable, {
			...edit,
			commands: [{ ...create, operationId: incompatible.key }],
		}).status,
		"rejected",
	);
	assert.equal(adapter.supported(incompatible, true), false);
});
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
