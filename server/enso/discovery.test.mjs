import assert from "node:assert/strict";
import test from "node:test";
import { discoverMethods, methods } from "./discovery.mjs";
import { initialSuggestions, liveSuggestions } from "./session.mjs";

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
test("uses runtime group order, documentation aliases and rank, never a module as a group", () => {
	const db = snapshot(
		{
			...method,
			documentation:
				"---\ngroup: Standard.Base.Selections\naliases: [pick, select]\nsuggested: 0\n---\nChoose rows.",
		},
		{
			...method,
			name: "hidden",
			documentation: "---\nprivate: true\n---\nInternal.",
		},
	);
	const [choice, ...others] = methods(
		{
			...db,
			groups: [
				{ library: "Demo.Tables", name: "Selections" },
				{ library: "Standard.Base", name: "Selections" },
			],
		},
		scope,
	);
	assert.equal(choice.category, "Selections");
	assert.equal(choice.groupId, "Standard.Base.Selections");
	assert.equal(choice.groupOrder, 1);
	assert.equal(choice.suggestedRank, 0);
	assert.equal(choice.documentation, "Choose rows.");
	assert.ok(choice.aliases.includes("pick"));
	assert.deepEqual(others, []);
	assert.equal(methods(db, scope)[0].category, "");
});

test("private overrides never expose a parent or make an ambiguous call editable", () => {
	const child = "Demo.Tables.Child";
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { editSource: true },
		nodes: [
			{
				id: "n",
				receiverTypes: [child],
				outputs: [{ id: "out", type: child }],
			},
		],
	};
	const request = {
		graphId: "g",
		revision: 1,
		context: { kind: "append", producer: { nodeId: "n", portId: "out" } },
	};
	const hidden = {
		...method,
		selfType: child,
		documentation: "---\nprivate: true\n---\nHidden.",
	};
	const type = {
		type: "type",
		module: "Demo.Tables",
		name: "Child",
		parentType: table,
	};
	const choices = (...others) =>
		discoverMethods(
			{ snapshot: snapshot(type, hidden, ...others) },
			graph,
			request,
		).components;
	assert.deepEqual(choices(method), []);
	const same = choices({ ...method, selfType: child, arguments: [] });
	assert.equal(same.length, 1);
	assert.match(same[0].unavailable, /Ambiguous/);
});

test("compact signatures abbreviate project types without rewriting default expressions", () => {
	const [entry] = methods(
		snapshot({
			...method,
			arguments: [
				{
					name: "value",
					reprType: "Demo.Tables.Table | Standard.Base.Data.Text.Text",
					hasDefault: true,
					defaultValue: "Demo.Tables.Table.empty",
				},
			],
		}),
		scope,
	);
	assert.equal(
		entry.compactSignature,
		"value: Table | Text = Demo.Tables.Table.empty → Table",
	);
});

test("sources follow a wildcard import of a deeper module and skip broken owners", () => {
	const from = "Standard.Base.Errors.Common";
	const session = {
		snapshot: snapshot(
			{ type: "type", name: "Broken" },
			{ type: "module" },
			{ type: "module", module: "Broken.Export", reexport: 42 },
			{
				...method,
				module: "Standard.Base.Internal.Foo",
				selfType: "Standard.Base.Internal.Foo.Foo",
				isStatic: true,
				name: "make",
				arguments: [],
				reexport: from,
			},
		),
	};
	const names = (importBindings, imports) =>
		discoverMethods(
			session,
			{
				graphId: "g",
				revision: 1,
				imports,
				importBindings,
				capabilities: { createSource: true, editSource: true },
				nodes: [],
			},
			{ graphId: "g", revision: 1, context: { kind: "source" } },
		).components.map((d) => d.name);
	assert.deepEqual(names([{ from, hidden: [] }], [from]), ["make"]);
	// Importing the module itself does not bring its exports into scope.
	assert.deepEqual(names([{ name: "Common", path: from }], [from]), []);
});

test("search skips suggestions without a module", () => {
	const session = {
		snapshot: snapshot(
			{ ...method, module: undefined, name: "choose_broken" },
			{ ...method, module: "Other.Tools", name: "choose_far" },
		),
	};
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [{ id: "a", outputs: [{ id: "out", type: table }] }],
	};
	const result = discoverMethods(session, graph, {
		graphId: "g",
		revision: 1,
		context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
		search: { text: "choose" },
	});
	assert.deepEqual(
		result.components.map((d) => d.name),
		["choose_far"],
	);
});

test("an existing call to a private method keeps its controls but stays out of the picker", () => {
	const graph = {
		graphId: "g",
		revision: 1,
		imports: ["Demo.Tables"],
		capabilities: { editSource: true },
		nodes: [
			{ id: "a", name: "a", outputs: [{ id: "out", type: table }] },
			{
				id: "b",
				name: "b",
				call: { callee: "a.choose", args: [] },
				inputs: [],
				outputs: [{ id: "out", type: table }],
			},
		],
	};
	const session = {
		snapshot: snapshot({
			...method,
			documentation: "---\nprivate: true\n---\nInternal.",
		}),
	};
	const choices = (configureNodeId) =>
		discoverMethods(session, graph, {
			graphId: "g",
			revision: 1,
			context: {
				kind: "append",
				producer: { nodeId: "a", portId: "out" },
				configureNodeId,
			},
		}).components;
	assert.deepEqual(choices(), []);
	assert.deepEqual(
		choices("b")?.map((d) => d.name),
		["choose"],
	);
});

test("ignores malformed optional group metadata", () => {
	const db = snapshot({
		...method,
		documentation: "---\ngroup: Rows\n---\nChoose rows.",
	});
	assert.equal(
		methods(
			{ ...db, groups: [null, {}, { library: "Demo.Tables", name: "Rows" }] },
			scope,
		)[0].category,
		"Rows",
	);
});

test("search pages public extension methods by rank against one suggestion version", () => {
	const graph = {
		graphId: "g",
		revision: 1,
		imports: ["Demo.Tables"],
		nodes: [{ id: "a", outputs: [{ id: "out", type: table }] }],
	};
	const entry = { ...method, module: "Extensions.Extra" };
	const session = {
		snapshot: snapshot(
			method,
			{ ...entry, name: "choose_rows" },
			entry,
			{ ...entry, name: "choose_wrong", selfType: "Number" },
			{ ...entry, name: "choose_local", reexports: ["Demo.Tables"] },
			{
				...entry,
				name: "choose_private",
				documentation: "---\nprivate: true\n---",
			},
			{
				...entry,
				name: "choose_hidden",
				documentation: "---\ninternal: true\n---",
			},
		),
	};
	const page = (offset = 0, version = 1) =>
		discoverMethods(session, graph, {
			graphId: "g",
			revision: 1,
			context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
			search: { text: "choose", offset, version, limit: 1 },
		});
	const first = page();
	assert.equal(first.components[0].qualifiedName, "Extensions.Extra.choose");
	assert.match(first.components[0].unavailable, /import/i);
	assert.equal(first.version, 1);
	assert.equal(first.next, 1);
	const second = page(first.next);
	assert.deepEqual(
		second.components.map((d) => d.name),
		["choose_rows"],
	);
	assert.equal(second.next, undefined);
	session.snapshot.currentVersion++;
	assert.equal(page(1).kind, "conflict");
});

test("source search limits projection to the ranked page and one lookahead", () => {
	let projections = 0;
	const entries = Array.from({ length: 200 }, (_, i) => ({
		...method,
		module: "Other.Tools",
		isStatic: true,
		name: "choose_" + i,
		get arguments() {
			projections++;
			return [];
		},
	}));
	const session = {
		snapshot: snapshot(...entries, {
			...method,
			module: "Other.Tools",
			isStatic: true,
			name: "choose",
		}),
	};
	const result = discoverMethods(
		session,
		{
			graphId: "g",
			revision: 1,
			capabilities: { createSource: true },
			nodes: [],
		},
		{
			graphId: "g",
			revision: 1,
			context: { kind: "source" },
			search: { text: "Table.choose", limit: 1000 },
		},
	);
	assert.equal(result.components.length, 40);
	assert.equal(result.components[0].name, "choose");
	assert.equal(result.next, 40);
	assert.ok(projections <= 41, String(projections) + " argument projections");
});

test("a same-version removal invalidates paging through inherited extensions", async () => {
	const db = liveSuggestions(
		initialSuggestions(
			snapshot(
				{ type: "type", name: "Child", module: "Demo", parentType: table },
				{ ...method, module: "More.Tools" },
				{ ...method, module: "More.Tools", name: "choose_next" },
			),
			[],
		),
	);
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [{ id: "a", outputs: [{ id: "out", type: "Demo.Child" }] }],
	};
	const page = (offset, version) =>
		discoverMethods(db, graph, {
			graphId: "g",
			revision: 1,
			context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
			search: { text: "choose", offset, version, limit: 1 },
		});
	const first = page(0);
	assert.equal(first.next, 1);
	await db.receive({ currentVersion: 1, updates: [{ type: "Remove", id: 1 }] });
	assert.equal(page(first.next, first.version).kind, "conflict");
	assert.equal(page(0).components[0].name, "choose_next");
});
test("unknown import scope never recommends a duplicate import", () => {
	const graph = {
		graphId: "g",
		revision: 1,
		importStatements: ["from More.Tools import all"],
		imports: [],
		capabilities: { createSource: true },
		nodes: [],
	};
	const session = {
		snapshot: snapshot({
			...method,
			module: "More.Tools",
			type: "constructor",
			arguments: undefined,
		}),
	};
	const result = discoverMethods(session, graph, {
		graphId: "g",
		revision: 1,
		context: { kind: "source" },
		search: { text: "choose" },
	});
	assert.doesNotMatch(
		result.components[0].unavailable,
		/requires an import|add it/i,
	);
});

test("favourites resolve only the exact public extension keys still available", () => {
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { createSource: true },
		nodes: [],
	};
	const ctor = {
		...method,
		module: "More.Tools",
		type: "constructor",
		arguments: [],
	};
	const session = {
		snapshot: snapshot(ctor, { ...ctor, module: "Other.Tools" }),
	};
	const search = (search) =>
		discoverMethods(session, graph, {
			graphId: "g",
			revision: 1,
			context: { kind: "source" },
			search,
		});
	const [first, second] = search({ text: "choose" }).components;
	assert.deepEqual(
		search({ text: "", keys: [second.key, "gone"] }).components,
		[second],
	);
	assert.notEqual(first.key, second.key);
});

test("losing the index invalidates search pages during reload and after removing the last entry", async () => {
	const load = Promise.withResolvers();
	const session = liveSuggestions(
		initialSuggestions(snapshot({ ...method, module: "Other.Tools" }), []),
		() => load.promise,
	);
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [{ id: "a", outputs: [{ id: "out", type: table }] }],
	};
	const query = {
		graphId: "g",
		revision: 1,
		context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
		search: { text: "choose", version: session.suggestionVersion },
	};
	assert.equal(discoverMethods(session, graph, query).components.length, 1);
	const reload = session.receive({ currentVersion: 4, updates: [] });
	assert.equal(discoverMethods(session, graph, query).kind, "conflict");
	load.resolve({ ...snapshot(method), currentVersion: 4 });
	await reload;
	query.search.version = session.suggestionVersion;
	await session.receive({
		currentVersion: 4,
		updates: [{ type: "Remove", id: 0 }],
	});
	assert.equal(discoverMethods(session, graph, query).kind, "conflict");
});

test("source discovery follows imported public modules and types to their own static methods", () => {
	const read = {
		type: "method",
		isStatic: true,
		module: "Standard.Base.Data",
		selfType: "Standard.Base.Data",
		name: "read",
		arguments: [
			{
				name: "path",
				reprType:
					"Standard.Base.Data.Text.Text | Standard.Base.System.File.File",
			},
		],
	};
	const file = {
		...read,
		module: "Standard.Base.System.File",
		selfType: "Standard.Base.System.File.File",
		name: "new",
	};
	const db = snapshot(
		{ type: "module", module: read.module, reexports: ["Standard.Base.Main"] },
		{
			type: "type",
			module: file.module,
			name: "File",
			reexport: "Standard.Base.Main",
		},
		read,
		file,
		{ ...file, selfType: file.module + ".Hidden" },
		{ ...file, module: "Other.Tools", name: "extension" },
		{ ...file, name: "secret", isPrivate: true },
		{
			type: "module",
			module: "Other.Tools",
			isInternal: true,
			reexport: "Standard.Base.Main",
		},
		{ ...read, module: "Other.Tools", selfType: "Other.Tools" },
	);
	const graph = {
		imports: ["Standard.Base"],
		nodes: [],
		capabilities: { createSource: true, editSource: true },
	};
	const pick = (search) =>
		discoverMethods({ snapshot: db }, graph, {
			context: { kind: "source" },
			search,
		}).components;
	assert.deepEqual(
		pick().map((d) => d.label),
		["Data.read", "File.new"],
	);
	assert.ok(pick().every((d) => !d.unavailable));
	assert.equal(pick()[0].arguments[0]?.file?.accept, ".csv");
	// The same types can mean a folder, which a chosen file can never be.
	const label = read.arguments[0].name;
	read.arguments[0].name = "directory";
	assert.equal(pick()[0].arguments[0]?.file, undefined);
	read.arguments[0].name = label;
	assert.deepEqual(
		pick({ text: "File.new" }).filter((d) => d.label === "File.new"),
		[],
	);
	graph.importBindings = [
		{ from: "Standard.Base", hidden: [] },
		{ name: "File", path: "Standard.Base.File" },
	];
	assert.equal(
		pick().find((c) => c.label === "File.new").unavailable,
		undefined,
	);
	graph.capabilities.editSource = false;
	assert.deepEqual(pick(), []);
	graph.capabilities.editSource = true;
	db.entries.push({
		id: 100,
		suggestion: {
			type: "module",
			module: "Other.Library.Data",
			reexport: "Standard.Base.Main",
			documentation: "---\nprivate: true\n---\n",
		},
	});
	assert.match(
		pick().find((d) => d.label === "Data.read").unavailable,
		/ambiguous/i,
	);
	db.entries.at(-1).suggestion.documentation = "";
	assert.match(
		pick().find((d) => d.label === "Data.read").unavailable,
		/ambiguous/i,
	);
	assert.equal(
		pick().find((d) => d.label === "File.new").unavailable,
		undefined,
	);
	graph.imports = [];
	assert.deepEqual(pick(), []);
});

test("different static calls still conflict on a shared owner name", () => {
	const db = snapshot(
		{
			type: "type",
			module: "Extra.Tools",
			name: "Table",
			reexport: "Standard.Base.Main",
		},
		...["Standard.Table.Table", "Extra.Tools"].map((module, i) => ({
			type: "method",
			isStatic: true,
			module,
			selfType: module + ".Table",
			name: i ? "open" : "new",
			arguments: [],
		})),
	);
	const graph = {
		imports: ["Standard.Base", "Standard.Table.Table"],
		nodes: [],
		capabilities: { createSource: true, editSource: true },
	};
	const choices = discoverMethods({ snapshot: db }, graph, {
		context: { kind: "source" },
	}).components;
	assert.equal(choices.length, 2);
	for (const c of choices) assert.match(c.unavailable, /ambiguous/i);
});

test("a module and its same-named type share the imported Table owner", () => {
	const module = "Standard.Table.Table";
	const db = snapshot(
		{ type: "type", module, name: "Table", reexport: "Standard.Table.Main" },
		...[module, module + ".Table"].map((selfType, i) => ({
			type: "method",
			isStatic: true,
			module,
			selfType,
			name: i ? "new" : "helper",
			arguments: [],
		})),
	);
	const graph = {
		imports: ["Standard.Table", module],
		nodes: [],
		capabilities: { createSource: true, editSource: true },
	};
	const choices = discoverMethods({ snapshot: db }, graph, {
		context: { kind: "source" },
	}).components;
	assert.equal(
		choices.find((c) => c.label === "Table.new").unavailable,
		undefined,
	);
});

test("a direct Table import does not bring reexported owners into scope", () => {
	const module = "Standard.Table.Table";
	const db = snapshot(
		{
			type: "type",
			name: "Foo",
			module: "Other.Library.Foo",
			reexport: module,
		},
		...[module, "Other.Library.Foo"].map((m) => ({
			type: "method",
			module: m,
			selfType: m + "." + m.split(".").at(-1),
			name: "new",
			arguments: [],
			isStatic: true,
		})),
	);
	const graph = {
		imports: [module],
		importBindings: [{ name: "Table", path: module }],
		nodes: [],
		capabilities: { editSource: true, createSource: true },
	};
	const result = discoverMethods({ snapshot: db }, graph, {
		context: { kind: "source" },
	});
	assert.deepEqual(
		result.components.map((c) => c.label),
		["Table.new"],
	);
});
