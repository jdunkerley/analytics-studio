import assert from "node:assert/strict";
import test from "node:test";
import { discoverMethods, methods } from "./discovery.mjs";

const table = "Demo.Tables.Table";
const scope = { receivers: [table], modules: ["Demo.Tables", "Project.Main"] };
const method = {
	type: "method",
	module: "Demo.Tables",
	selfType: table,
	isStatic: false,
	name: "choose",
	returnType: table,
	documentation: "Choose a column.",
	arguments: [
		{ name: "self", reprType: table, hasDefault: false },
		{
			name: "column",
			reprType: "Text | Integer",
			hasDefault: true,
			defaultValue: 'Missing_Argument.throw "column"',
		},
		{
			name: "order",
			reprType: "Order",
			hasDefault: true,
			defaultValue: "..Ascending",
			tagValues: ["Ascending", "Descending"],
		},
	],
};
function snapshot(...entries) {
	return {
		currentVersion: 1,
		entries: entries.map((suggestion, id) => ({ id, suggestion })),
	};
}
test("projects visible methods with distinct identity and preserves backend defaults", () => {
	const db = snapshot(
		method,
		{ ...method, module: "Project.Main" },
		{ ...method, module: "Other.Main" },
		{ ...method, isStatic: true },
		{ ...method, selfType: "Integer" },
		{ ...method, fromCatalogue: true },
	);
	const choices = methods(db, scope);
	assert.equal(choices.length, 2);
	assert.notEqual(choices[0].key, choices[1].key);
	assert.equal(choices[0].documentation, method.documentation);
	assert.deepEqual(choices[0].arguments, [
		{ label: "column", type: "Text | Integer", optional: false, choices: [] },
		{
			label: "order",
			type: "Order",
			optional: true,
			defaultExpression: "..Ascending",
			choices: ["Ascending", "Descending"],
		},
	]);
	assert.deepEqual(choices[0].defaults, ["", ""]);
	assert.equal(
		methods(snapshot({ ...method, module: "Project.Main" }), scope)[0].key,
		choices[1].key,
	);
});
test("native scope resolves receiver methods, including defaults, without leaking another type", () => {
	const type = "Standard.Table.Table.Table";
	const graph = {
		graphId: "g",
		revision: 2,
		nodes: [{ id: "a", outputs: [{ id: "out", type }] }],
	};
	const session = {
		types: new Map([["a", [type]]]),
		snapshot: snapshot(
			{
				...method,
				module: "Standard.Table.Table",
				selfType: type,
				name: "take",
				arguments: [
					{
						name: "range",
						reprType: "Other | Standard.Base.Data.Numbers.Integer",
						hasDefault: true,
						defaultValue: "First",
					},
				],
			},
			method,
		),
	};
	const request = {
		graphId: "g",
		revision: 2,
		context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
	};
	for (const context of [
		{ kind: "append" },
		{ kind: "append", producer: null },
		{ kind: "source" },
	])
		assert.equal(
			discoverMethods(session, graph, { ...request, context }).kind,
			"unavailable",
		);
	const result = discoverMethods(session, graph, request);
	assert.equal(result.components.length, 1);
	assert.equal(result.components[0].arguments[0].literal, true);
	assert.equal(result.components[0].arguments[0].defaultExpression, "First");
	// A pending candidate changes the runtime type before the graph commits.
	session.types.set("a", ["Standard.Base.Data.Numbers.Integer"]);
	assert.deepEqual(discoverMethods(session, graph, request), result);
	assert.equal(
		discoverMethods(session, graph, { ...request, revision: 1 }).kind,
		"conflict",
	);
	assert.equal(
		discoverMethods(session, graph, {
			...request,
			context: { kind: "append", producer: { nodeId: "a", portId: "bad" } },
		}).kind,
		"unavailable",
	);
});
test("overloads have distinct keys and repeated signatures appear only once", () => {
	const overload = { ...method, arguments: [method.arguments[0]] };
	const entries = methods(snapshot(method, overload, method), scope);
	assert.equal(entries.length, 2);
	assert.equal(new Set(entries.map((d) => d.key)).size, 2);
});

test("favourite identity survives default and tag changes but distinguishes argument types", () => {
	const key = (s) => methods(snapshot(s), scope)[0].key;
	const updated = structuredClone(method);
	updated.arguments[2].defaultValue = "..Descending";
	updated.arguments[2].tagValues.reverse();
	assert.equal(key(method), key(updated));
	updated.arguments[2].reprType = "OtherOrder";
	assert.notEqual(key(method), key(updated));
});

test("include parent receiver methods once even with cyclic type metadata", () => {
	const child = "Demo.Tables.Integer";
	const parent = "Demo.Tables.Number";
	const db = snapshot(
		{ ...method, selfType: parent },
		{
			type: "type",
			name: "Integer",
			module: "Demo.Tables",
			parentType: parent,
		},
		{ type: "type", name: "Number", module: "Demo.Tables", parentType: child },
		method,
	);
	const graph = {
		graphId: "p",
		revision: 1,
		nodes: [
			{
				id: "n",
				receiverTypes: [child],
				outputs: [{ id: "result", type: child }],
			},
		],
	};
	const result = discoverMethods(
		{ snapshot: db, types: new Map([["n", [child]]]) },
		graph,
		{
			graphId: "p",
			revision: 1,
			context: { kind: "append", producer: { nodeId: "n", portId: "result" } },
		},
	);
	assert.deepEqual(
		result.components.map((c) => c.receiverType),
		[parent],
	);
});

test("child overrides hide ancestor names and retain distinct same-level extensions", () => {
	const child = "Demo.Tables.Integer",
		parent = "Demo.Tables.Number";
	const db = snapshot(
		{ ...method, selfType: parent },
		{ ...method, selfType: parent, name: "other" },
		{
			type: "type",
			module: "Demo.Tables",
			name: "Integer",
			parentType: parent,
		},
		{ ...method, selfType: child },
		{ ...method, selfType: child, module: "Standard.Base" },
	);
	const result = discoverMethods(
		{ snapshot: db, types: new Map([["n", [child]]]) },
		{
			graphId: "g",
			revision: 1,
			nodes: [{ id: "n", outputs: [{ id: "out", type: child }] }],
		},
		{
			graphId: "g",
			revision: 1,
			context: { kind: "append", producer: { nodeId: "n", portId: "out" } },
		},
	);
	assert.deepEqual(
		result.components.map((c) => [c.receiverType, c.name]),
		[
			[child, "choose"],
			[child, "choose"],
			[parent, "other"],
		],
	);
});

test("refresh preserves SDK conflict and missing port responses", () => {
	const graph = { graphId: "g", revision: 1, nodes: [] };
	const request = {
		graphId: "g",
		revision: 0,
		context: { kind: "append", producer: { nodeId: "missing", portId: "out" } },
	};
	assert.equal(
		discoverMethods({ refreshing: true }, graph, request).kind,
		"conflict",
	);
	assert.equal(
		discoverMethods({ refreshing: true }, graph, { ...request, revision: 1 })
			.message,
		"Output unavailable.",
	);
});
