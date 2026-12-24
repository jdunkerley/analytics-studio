import assert from "node:assert/strict";
import test from "node:test";
import * as adapter from "./commands.mjs";
import { discoverMethods, methods, wireSources } from "./discovery.mjs";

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
test("editable discovery accepts general functions, required feeds and omitted arguments", () => {
	const right = { ...graph.nodes[0], id: "b", name: "other" };
	const editable = {
		...graph,
		capabilities: { editSource: true },
		nodes: [...graph.nodes, right],
	};
	const session = {
		snapshot: {
			entries: [
				{
					suggestion: {
						...suggestion,
						name: "combine",
						arguments: [
							{
								name: "right",
								reprType: type,
								hasDefault: true,
								defaultValue: 'Missing_Argument."right".throw',
							},
							{
								name: "flag",
								reprType: "Standard.Base.Data.Boolean.Boolean | Project.Report",
								hasDefault: true,
								defaultValue: "False",
							},
							{
								name: "prefix",
								reprType: "Standard.Base.Data.Text.Text",
								hasDefault: true,
								defaultValue: '"Right "',
							},
						],
					},
				},
			],
		},
	};
	const context = { kind: "append", producer };
	const [d] = discoverMethods(session, editable, {
		...graph,
		context,
	}).components;
	assert.equal(d.arguments[0].optional, false);
	assert.deepEqual(d.arguments[0].choices, ["trips", "other"]);
	const make = (values, target = editable) =>
		adapter.plan(session, target, {
			...edit,
			commands: [{ ...command, operationId: d.key, values }],
		});
	assert.equal(make(["other", "", JSON.stringify("test")]).status, "ready");
	assert.equal(make([""]).status, "rejected");
	assert.equal(make(["absent"]).status, "rejected");
	assert.equal(make(["other", "trips"]).status, "rejected");
	assert.equal(make(["other", "False"]).status, "ready");
	const existing = {
		...editable,
		nodes: [
			...editable.nodes,
			{
				id: "t",
				name: "t",
				call: {
					callee: "trips.combine",
					args: [
						{ name: "right", code: "other" },
						{ name: "flag", code: "trips" },
					],
				},
			},
		],
	};
	const configure = (flag) =>
		adapter.plan(session, existing, {
			...edit,
			commands: [
				{
					kind: "configure",
					nodeId: "t",
					producer,
					operationId: d.key,
					values: ["other", flag, JSON.stringify("changed")],
				},
			],
		});
	assert.equal(configure("trips").status, "ready");
	assert.equal(configure("other").status, "rejected");
	assert.equal(
		make(["other"], { ...editable, capabilities: {} }).status,
		"rejected",
	);
});

test("ambiguous receiver calls cannot run through either descriptor", () => {
	const current = {
		...graph,
		imports: ["Project.Main"],
		capabilities: { editSource: true },
	};
	const db = {
		snapshot: {
			entries: [
				{ suggestion },
				{ suggestion: { ...suggestion, module: "Project.Main" } },
			],
		},
	};
	const choices = discoverMethods(db, current, {
		...graph,
		context: { kind: "append", producer },
	}).components;
	assert.equal(choices.length, 2);
	for (const d of choices) {
		assert.match(d.unavailable ?? "", /ambiguous/i);
		assert.equal(
			adapter.plan(db, current, {
				...edit,
				commands: [{ ...command, operationId: d.key }],
			}).status,
			"rejected",
		);
	}
});
test("an existing non-card feed remains a visible expression", () => {
	const current = {
		...graph,
		capabilities: { editSource: true },
		nodes: [
			...graph.nodes,
			{
				id: "t",
				name: "t",
				call: {
					callee: "trips.combine",
					args: [{ name: "right", code: "(Table.new [])" }],
				},
			},
		],
	};
	const db = {
		snapshot: {
			entries: [
				{
					suggestion: {
						...suggestion,
						name: "combine",
						arguments: [{ name: "right", reprType: type }],
					},
				},
			],
		},
	};
	const [d] = discoverMethods(db, current, {
		...graph,
		context: { kind: "append", producer, configureNodeId: "t" },
	}).components;
	assert.equal(d.arguments[0].editor, "expression");
	assert.deepEqual(d.defaults, ["(Table.new [])"]);
	assert.equal(
		adapter.plan(db, current, {
			...edit,
			commands: [
				{
					kind: "configure",
					nodeId: "t",
					producer,
					operationId: d.key,
					values: d.defaults,
				},
			],
		}).status,
		"ready",
	);
});

test("receiver overrides shadow inherited methods without hiding distinct names", () => {
	const current = { ...graph, capabilities: { editSource: true } };
	const parent = "Standard.Table.Table.Parent";
	const db = {
		snapshot: {
			entries: [
				{
					suggestion: {
						type: "type",
						module: "Standard.Table.Table",
						name: "Table",
						parentType: parent,
					},
				},
				{ suggestion },
				{ suggestion: { ...suggestion, selfType: parent } },
				{ suggestion: { ...suggestion, selfType: parent, name: "other" } },
			],
		},
	};
	const choices = discoverMethods(db, current, {
		...graph,
		context: { kind: "append", producer },
	}).components;
	assert.deepEqual(
		choices.map((d) => [d.name, d.receiverType, d.unavailable]),
		[
			["take", type, undefined],
			["other", parent, undefined],
		],
	);
});

test("feed choices and validation include inherited and secondary runtime types", () => {
	const current = {
		...graph,
		capabilities: { editSource: true },
		nodes: [
			...graph.nodes,
			...["Demo.Child", "Demo.Scalar"].map((t, i) => ({
				id: "n" + i,
				name: "other" + i,
				outputs: [{ id: "result", type: t }],
				receiverTypes: i ? [t, type] : [t],
			})),
		],
	};
	const db = {
		snapshot: {
			entries: [
				{
					suggestion: {
						type: "type",
						module: "Demo",
						name: "Child",
						parentType: type,
					},
				},
				{
					suggestion: {
						...suggestion,
						name: "combine",
						arguments: [{ name: "right", reprType: type }],
					},
				},
			],
		},
	};
	const [d] = discoverMethods(db, current, {
		...graph,
		context: { kind: "append", producer },
	}).components;
	assert.deepEqual(d.arguments[0].choices, ["trips", "other0", "other1"]);
	assert.equal(
		adapter.plan(db, current, {
			...edit,
			commands: [{ ...command, operationId: d.key, values: ["other0"] }],
		}).status,
		"ready",
	);
});

test("a multiline text argument keeps the original block", () => {
	const current = {
		...graph,
		capabilities: { editSource: true },
		nodes: [
			...graph.nodes,
			{
				id: "t",
				name: "t",
				call: {
					callee: "trips.combine",
					args: [
						{
							name: "right",
							text: "first\nsecond",
							code: '"""\n    first\n    second',
						},
					],
				},
			},
		],
	};
	const db = {
		snapshot: {
			entries: [
				{
					suggestion: {
						...suggestion,
						name: "combine",
						arguments: [
							{ name: "right", reprType: "Standard.Base.Data.Text.Text" },
						],
					},
				},
			],
		},
	};
	const [d] = discoverMethods(db, current, {
		...graph,
		context: { kind: "append", producer, configureNodeId: "t" },
	}).components;
	assert.equal(d.arguments[0].editor, "expression");
	assert.deepEqual(d.defaults, ['"""\n    first\n    second']);
	assert.equal(
		adapter.plan(db, current, {
			...edit,
			commands: [
				{
					kind: "configure",
					nodeId: "t",
					producer,
					operationId: d.key,
					values: d.defaults,
				},
			],
		}).status,
		"ready",
	);
});

test("maps concrete suggestions to inline controls without guessing union literals", () => {
	const types = [
		"Numbers.Integer",
		"Numbers.Float",
		"Boolean.Boolean",
		"Time.Date.Date",
		"Time.Time_Of_Day.Time_Of_Day",
		"Time.Date_Time.Date_Time",
		"Text.Text",
		"Text.Text",
	];
	const db = {
		snapshot: {
			entries: [
				{
					suggestion: {
						...suggestion,
						arguments: types.map((t, i) => ({
							name: i === 7 ? "password" : "arg" + i,
							reprType: "Standard.Base.Data." + t,
						})),
					},
				},
			],
		},
	};
	const [d] = discoverMethods(
		db,
		{ ...graph, capabilities: { editSource: true } },
		{ ...graph, context: { kind: "append", producer } },
	).components;
	assert.deepEqual(
		d.arguments.map((a) => a.widget),
		[
			"integer",
			"float",
			"boolean",
			"date",
			"time",
			"datetime",
			"string",
			"password",
		],
	);
});

import { displayValue } from "./literals.mjs";

test("only required passwords prevent creating a call", () => {
	for (const hasDefault of [true, false]) {
		const db = {
			snapshot: {
				entries: [
					{
						suggestion: {
							...suggestion,
							arguments: [
								{
									name: "password",
									reprType: "Standard.Base.Data.Text.Text",
									hasDefault,
								},
							],
						},
					},
				],
			},
		};
		const [d] = discoverMethods(
			db,
			{ ...graph, capabilities: { editSource: true } },
			{ ...graph, context: { kind: "append", producer } },
		).components;
		assert.equal(
			d.unavailable,
			hasDefault ? undefined : "Secure binding unavailable.",
		);
	}
});
test("password defaults never reach descriptor keys or hints", () => {
	const args = [
		{
			name: "db_password",
			reprType: "Standard.Base.Data.Text.Text",
			hasDefault: true,
			defaultValue: "private-fixture-marker",
		},
	];
	const snapshot = {
		entries: [{ suggestion: { ...suggestion, arguments: args } }],
	};
	const ds = methods(snapshot, {
		receivers: [type],
		modules: [suggestion.module],
	});
	assert.equal(ds.length, 1);
	assert.equal(JSON.stringify(ds).includes("private-fixture-marker"), false);
});
test("integer controls reject fractional values before execution", () => {
	const current = { ...graph, capabilities: { editSource: true } };
	const result = adapter.plan(session, current, {
		...edit,
		commands: [{ ...command, values: ["1.5"] }],
	});
	assert.equal(result.status, "rejected");
});
for (const [widget, value] of [
	["integer", "-2"],
	["float", "-2.25"],
])
	test("preserves signed " + widget + " controls", () => {
		const a = { widget, feeds: [] };
		assert.equal(displayValue(a, value), value);
		assert.equal(a.widget, widget);
	});

test("restricted take can configure only its own integer or default", () => {
	const node = {
		id: "t",
		name: "taken",
		call: { callee: "trips.take", args: [] },
		inputs: [{ id: "self", binding: { kind: "connection", source: producer } }],
		outputs: [],
	};
	const g = { ...graph, nodes: [...graph.nodes, node] };
	const configure = (values, nodeId = "t") =>
		adapter.plan(session, g, {
			...edit,
			commands: [{ ...command, kind: "configure", nodeId, values }],
		});
	for (const values of [["2"], [""], ["-1"]])
		assert.equal(configure(values).status, "ready");
	for (const values of [["trips"], ["1.2"], ["2", "1"], [2]])
		assert.equal(configure(values).status, "rejected");
	assert.equal(configure(["1"], "trips").status, "rejected");
});
test("tagged Boolean uses the inline Boolean widget", () => {
	const snapshot = {
		entries: [
			{
				suggestion: {
					...suggestion,
					arguments: [
						{
							name: "flag",
							reprType: "Standard.Base.Data.Boolean.Boolean",
							tagValues: ["True", "False"],
						},
					],
				},
			},
		],
	};
	const result = discoverMethods(
		{ snapshot },
		{ ...graph, capabilities: { editSource: true } },
		{ ...graph, context: { kind: "append", producer } },
	);
	assert.equal(result.components[0].arguments[0].widget, "boolean");
});
test("reject exponent spellings that are not Enso numeric literals", async () => {
	const { validateLiteral } = await import("./literals.mjs");
	for (const value of ["1e5", "1.5E-3"])
		assert.throws(() => validateLiteral({ widget: "float" }, value), /float/);
});

test("Boolean literal tags and like-named connections round-trip independently", async () => {
	const { literalCode } = await import("./literals.mjs");
	const a = { widget: "boolean", feeds: ["false", "true"] };
	for (const name of a.feeds) {
		const token = "boolean:" + name;
		const code = name === "false" ? "False" : "True";
		assert.equal(literalCode(a, token), code);
		assert.equal(displayValue(a, code), token);
		assert.equal(literalCode(a, name), name);
		assert.equal(displayValue(a, name), name);
	}
});

test("wire previews check both swap directions, type, order, identity and editing access", () => {
	const ref = (nodeId, portId = "result") => ({ nodeId, portId });
	const link = (nodeId) => ({ kind: "connection", source: ref(nodeId) });
	const node = (id, from, output = type) => ({
		id,
		name: id,
		inputs: from ? [{ id: "self", type, binding: link(from) }] : [],
		outputs: [{ id: "result", type: output }],
	});
	const g = {
		...graph,
		capabilities: { editSource: true, connect: true },
		nodes: [
			node("a"),
			node("b", "a"),
			node("n", "a", "Integer"),
			node("c", "b"),
			node("d", "c"),
		],
	};
	const set = (id, source) => ({
		kind: "setInput",
		target: ref(id, "self"),
		binding: link(source),
	});
	const swap = (a, b) => ({
		kind: "swapInputs",
		first: ref(a, "self"),
		second: ref(b, "self"),
	});
	const run = (command, project = g, revision = 3) =>
		adapter.plan(session, project, {
			...edit,
			baseRevision: revision,
			commands: [command],
		}).status;
	assert.equal(run(set("c", "a")), "ready");
	for (const portId of ["password", "db_PASSWORD", "#2", "ordinary"]) {
		const input = { id: portId, type, binding: link("a") };
		const unresolved = {
			...g,
			nodes: [...g.nodes, { ...node("locked"), inputs: [input] }],
		};
		const target = ref("locked", portId);
		const expected = portId === "ordinary" ? "ready" : "rejected";
		assert.equal(run({ ...set("locked", "b"), target }, unresolved), expected);
		assert.equal(
			run({ ...swap("locked", "c"), first: target }, unresolved),
			expected,
		);
		assert.equal(
			run({ ...swap("c", "locked"), second: target }, unresolved),
			expected,
		);
	}
	assert.equal(run(swap("n", "c")), "ready");
	assert.equal(run(set("c", "b")), "unchanged");
	assert.equal(run(swap("b", "n")), "unchanged");
	assert.equal(run(set("c", "a"), g, 2), "conflict");
	assert.equal(run(set("c", "a"), { ...g, capabilities: {} }), "rejected");
	for (const command of [
		swap("b", "d"),
		swap("d", "b"),
		set("c", "n"),
		set("c", "d"),
		set("c", "c"),
		set("x", "a"),
		{ ...set("c", "b"), binding: { kind: "default" } },
		{ ...set("c", "a"), target: ref("c", "unknown") },
		{
			...set("c", "a"),
			binding: { kind: "connection", source: ref("a", "invalid") },
		},
	])
		assert.equal(run(command), "rejected");
});

test("competing descriptors reject wires on named inputs instead of comparing types", () => {
	for (const isStatic of [false, true]) {
		const method = {
			...suggestion,
			name: "combine",
			isStatic,
			arguments: [{ name: "right", reprType: type }],
		};
		const db = { snapshot: { entries: [{ suggestion: method }] } };
		const input = (id) => ({
			id,
			type,
			binding: {
				kind: "connection",
				source: { nodeId: "left", portId: "result" },
			},
		});
		const g = {
			...graph,
			imports: ["Standard.Table.Table"],
			capabilities: { editSource: true, createSource: true, connect: true },
			nodes: [
				...["left", "other"].map((id) => ({
					id,
					name: id,
					inputs: [],
					outputs: [{ id: "result", type }],
				})),
				{
					id: "pair",
					name: "pair",
					call: {
						callee: (isStatic ? "Table" : "left") + ".combine",
						args: [{ name: "right", code: "left" }],
					},
					inputs: [...(isStatic ? [] : [input("self")]), input("right")],
					outputs: [{ id: "result", type }],
				},
			],
		};
		const move = () =>
			adapter.plan(db, g, {
				...edit,
				commands: [
					{
						kind: "setInput",
						target: { nodeId: "pair", portId: "right" },
						binding: {
							kind: "connection",
							source: { nodeId: "other", portId: "result" },
						},
					},
				],
			}).status;
		assert.equal(move(), "ready");
		db.snapshot.entries.push({
			suggestion: {
				...method,
				arguments: [{ name: "right", reprType: "Demo.Unrelated" }],
			},
		});
		assert.equal(move(), "rejected");
		// A known conflict still applies while suggestions recover.
		const { snapshot } = db;
		const pair = g.nodes.at(-1);
		wireSources(snapshot, g)(pair, undefined);
		db.snapshot = undefined;
		assert.equal(move(), "rejected");
		for (const p of pair.inputs) delete p.compatibleSources;
		assert.equal(move(), "ready");
		db.snapshot = snapshot;
		// Without a matching method there is nothing to contradict the types.
		db.snapshot.entries = [];
		assert.equal(move(), "ready");
	}
});

test("wires on a source follow the picker when its short name is ambiguous", () => {
	const module = (name, reexport = "Standard.Base.Main") => ({
		suggestion: { type: "module", module: name, reexport },
	});
	const read = (name) => ({
		suggestion: {
			...suggestion,
			module: name,
			selfType: name,
			name: "read",
			isStatic: true,
			arguments: [{ name: "path", reprType: type }],
		},
	});
	const base = [module("Standard.Base.Data"), read("Standard.Base.Data")];
	const star = { from: "Standard.Base", hidden: [] };
	for (const [reason, entries, bindings, expected] of [
		["one owner", base, [star], "ready"],
		[
			"an import alias takes the name",
			base,
			[star, { name: "Data", path: "Other.Tools" }],
			"rejected",
		],
		[
			"another exported owner lacks the method",
			[...base, module("Other.Data", "Standard.Base")],
			[star],
			"rejected",
		],
		[
			"another exported owner has the method",
			[...base, module("Other.Data", "Standard.Base"), read("Other.Data")],
			[star],
			"rejected",
		],
	])
		for (const name of ["path", undefined]) {
			const portId = name ?? "#1";
			const db = { snapshot: { entries } };
			const g = {
				...graph,
				imports: ["Standard.Base"],
				importBindings: bindings,
				capabilities: { editSource: true, createSource: true, connect: true },
				nodes: [
					...["left", "other"].map((id) => ({
						id,
						name: id,
						inputs: [],
						outputs: [{ id: "result", type }],
					})),
					{
						id: "pair",
						name: "pair",
						call: { callee: "Data.read", args: [{ name, code: "left" }] },
						inputs: [
							{
								id: portId,
								type,
								binding: {
									kind: "connection",
									source: { nodeId: "left", portId: "result" },
								},
							},
						],
						outputs: [{ id: "result", type }],
					},
				],
			};
			const { status } = adapter.plan(db, g, {
				...edit,
				commands: [
					{
						kind: "setInput",
						target: { nodeId: "pair", portId },
						binding: {
							kind: "connection",
							source: { nodeId: "other", portId: "result" },
						},
					},
				],
			});
			assert.equal(status, expected, reason + " " + portId);
		}
});

test("positional and receiver wires accept sibling types but respect method overrides", () => {
	const db = {
		snapshot: {
			entries: [
				...["Left", "Right", "Override"].map((name) => ({
					suggestion: { type: "type", module: "Demo", name, parentType: type },
				})),
				...[type, "Demo.Override"].map((selfType) => ({
					suggestion: {
						...suggestion,
						selfType,
						name: "combine",
						arguments: [{ name: "right", reprType: type + " | Demo.Extra" }],
					},
				})),
			],
		},
	};
	const nodes = ["Left", "Right", "Override", "Extra"].map((name) => ({
		id: name,
		name: name.toLowerCase(),
		inputs: [],
		outputs: [{ id: "result", type: "Demo." + name }],
	}));
	const pair = {
		id: "pair",
		name: "pair",
		call: { callee: "left.combine", args: [{ code: "left" }] },
		inputs: ["self", "#1"].map((id) => ({
			id,
			type: "Demo.Left",
			binding: {
				kind: "connection",
				source: { nodeId: "Left", portId: "result" },
			},
		})),
		outputs: [],
	};
	const g = {
		...graph,
		capabilities: { editSource: true, connect: true },
		nodes: [...nodes, pair],
	};
	const result = discoverMethods(db, g, {
		...graph,
		context: {
			kind: "append",
			producer: pair.inputs[0].binding.source,
			configureNodeId: "pair",
		},
	});
	pair.parameters = result.components[0];
	wireSources(db.snapshot, g)(pair, pair.parameters);
	const targets = adapter.discover(db, g, {
		graphId: g.graphId,
		revision: g.revision,
		context: {
			kind: "targets",
			producer: { nodeId: "Right", portId: "result" },
		},
	});
	assert.equal(targets.kind, "targets");
	assert.equal(
		targets.choices.find((c) => c.target.portId === "#1").preview.status,
		"ready",
	);
	const move = (portId, nodeId, targetGraph = g) =>
		adapter.plan(db, targetGraph, {
			...edit,
			commands: [
				{
					kind: "setInput",
					target: { nodeId: "pair", portId },
					binding: { kind: "connection", source: { nodeId, portId: "result" } },
				},
			],
		}).status;
	// The same projected type must not override an ambiguous method on the original receiver.
	nodes[1].outputs[0].type = "Demo.Left";
	db.snapshot.entries.push({
		suggestion: { ...suggestion, name: "combine", arguments: [] },
	});
	assert.equal(move("self", "Right"), "rejected");
	const ambiguous = adapter.discover(db, g, {
		graphId: g.graphId,
		revision: g.revision,
		context: {
			kind: "targets",
			producer: { nodeId: "Right", portId: "result" },
		},
	});
	assert.equal(
		ambiguous.choices.find((c) => c.target.portId === "self").preview.status,
		"rejected",
	);
	// Only the proposed receiver exposes competing methods.
	nodes[0].outputs[0].type =
		nodes[1].outputs[0].type =
		pair.inputs[0].type =
			"Demo.Extra";
	nodes[1].receiverTypes = ["Demo.Right"];
	assert.equal(move("self", "Right"), "rejected");
	const replacement = adapter.discover(db, g, {
		graphId: g.graphId,
		revision: g.revision,
		context: {
			kind: "targets",
			producer: { nodeId: "Right", portId: "result" },
		},
	});
	assert.equal(
		replacement.choices.find((c) => c.target.portId === "self").preview.status,
		"rejected",
	);
	const snapshot = db.snapshot;
	wireSources(snapshot, g)(pair, undefined);
	db.snapshot = undefined;
	const other = {
		...pair,
		id: "other",
		name: "other",
		inputs: [
			{
				...pair.inputs[0],
				compatibleSources: ["Left"],
				binding: {
					kind: "connection",
					source: { nodeId: "Right", portId: "result" },
				},
			},
		],
	};
	const swap = () =>
		adapter.plan(
			db,
			{ ...g, nodes: [...g.nodes, other] },
			{
				...edit,
				commands: [
					{
						kind: "swapInputs",
						first: { nodeId: "pair", portId: "self" },
						second: { nodeId: "other", portId: "self" },
					},
				],
			},
		).status;
	assert.equal(move("self", "Right"), "rejected");
	assert.equal(swap(), "rejected");
	pair.inputs[0].compatibleSources = ["Right"];
	assert.equal(swap(), "ready");
	assert.equal(move("self", "Right"), "ready");
	// A retained source must still have the receiver's type.
	const retained = nodes[1].outputs[0].type;
	nodes[1].outputs[0].type = "Demo.Other";
	assert.equal(move("self", "Right"), "rejected");
	nodes[1].outputs[0].type = retained;
	db.snapshot = snapshot;
	nodes[0].outputs[0].type = pair.inputs[0].type = "Demo.Left";
	delete nodes[1].receiverTypes;
	db.snapshot.entries.pop();
	nodes[1].outputs[0].type = "Demo.Right";
	const cached = pair.inputs[1].compatibleSources;
	pair.inputs[1].compatibleSources = [];
	assert.equal(move("#1", "Right"), "ready");
	pair.inputs[1].compatibleSources = cached;
	const before = db.snapshot;
	db.snapshot = undefined;
	nodes[1].outputs[0].type = "Demo.Left";
	assert.equal(move("self", "Right"), "ready");
	assert.equal(move("#1", "Right"), "rejected");
	nodes[1].outputs[0].type = "Demo.Right";
	db.snapshot = before;
	assert.equal(move("#1", "Right"), "ready");
	assert.equal(move("#1", "Extra"), "ready");
	assert.equal(move("self", "Right"), "ready");
	assert.equal(move("self", "Override"), "rejected");
	assert.equal(move("self", "Extra"), "rejected");
	// A supplied password prevents form editing, but the receiver is still resolved.
	for (const { suggestion: method } of db.snapshot.entries)
		if (method.name === "combine")
			method.arguments.push({
				name: "password",
				reprType: "Standard.Base.Data.Text.Text",
			});

	nodes[2].outputs[0].type = "Demo.Left";
	nodes[2].receiverTypes = ["Demo.Left", "Demo.Override"];
	const text = "Standard.Base.Data.Text.Text";
	for (const [right, password] of [
		["#1", "#2"],
		["right", "password"],
		["#1", "password"],
		["right", "#2"],
	]) {
		const target = {
			id: pair.id,
			name: pair.name,
			outputs: [],
			call: {
				callee: pair.call.callee,
				args: [
					{ code: "left", name: right === "right" ? right : undefined },
					{ code: "one", name: password === "password" ? password : undefined },
				],
			},
			inputs: [
				{ id: "self", type: "Demo.Left", binding: pair.inputs[0].binding },
				{ id: right, type: "Demo.Left", binding: pair.inputs[1].binding },
				{
					id: password,
					type: text,
					binding: {
						kind: "connection",
						source: { nodeId: "one", portId: "result" },
					},
				},
			],
		};
		const fresh = {
			...g,
			nodes: [
				...nodes,
				...["one", "two"].map((id) => ({
					id,
					name: id,
					inputs: [],
					outputs: [{ id: "result", type: text }],
				})),
				target,
			],
		};
		const unknown = right === "#1" ? "#3" : "unknown";
		target.call.args.push({
			code: "one",
			name: unknown === "#3" ? undefined : unknown,
		});
		target.inputs.push({ ...target.inputs[2], id: unknown });
		const locked = discoverMethods(db, fresh, {
			...graph,
			context: {
				kind: "append",
				producer: pair.inputs[0].binding.source,
				configureNodeId: "pair",
			},
		}).components[0];
		if (right === "right" && password === "#2") {
			assert.equal(locked.unavailable, "Edit this call in Code.");
			wireSources(db.snapshot, fresh)(target, locked);
			assert.equal(move(password, "two", fresh), "rejected");
			assert.equal(move(right, "Right", fresh), "rejected");
			assert.equal(move("self", "Right", fresh), "ready");
			for (const { suggestion: method } of db.snapshot.entries)
				if (method.name === "combine")
					method.arguments.splice(-1, 0, { name: "user", reprType: text });
			target.call.args[2] = { code: "two" };
			target.inputs[3] = {
				id: "#3",
				type: text,
				binding: {
					kind: "connection",
					source: { nodeId: "two", portId: "result" },
				},
			};
			const shifted = discoverMethods(db, fresh, {
				...graph,
				context: {
					kind: "append",
					producer: pair.inputs[0].binding.source,
					configureNodeId: "pair",
				},
			}).components[0];
			wireSources(db.snapshot, fresh)(target, shifted);
			assert.equal(move("#3", "one", fresh), "rejected");
			assert.deepEqual(target.inputs[3].compatibleSources, []);
			assert.equal(
				adapter.plan(db, fresh, {
					...edit,
					commands: [
						{
							kind: "swapInputs",
							first: { nodeId: pair.id, portId: "#2" },
							second: { nodeId: pair.id, portId: "#3" },
						},
					],
				}).status,
				"rejected",
			);
			continue;
		}
		assert.equal(locked.unavailable, "Secure binding unavailable.");
		wireSources(db.snapshot, fresh)(target, locked);
		assert.equal(move(unknown, "two", fresh), "rejected");
		assert.equal(move("self", "Override", fresh), "rejected");
		assert.equal(move("self", "Right", fresh), "ready");
		assert.equal(move(right, "Right", fresh), "ready");
		assert.equal(move(right, "Extra", fresh), "ready");
		assert.equal(move(password, "two", fresh), "rejected");
	}
});
test("rollback compares confirmed graph and results independent of live parameters", async () => {
	const { sameProjection } = await import("./project.mjs");
	const saved = {
		graph: {
			...graph,
			nodes: graph.nodes.map((n) => ({ ...n, parameters: { key: "dynamic" } })),
		},
		snapshot: { source: "x", steps: [1] },
	};
	const restored = { ...saved, graph };
	assert.equal(sameProjection(saved, restored), true);
	assert.equal(
		sameProjection(saved, {
			...restored,
			snapshot: { source: "x", steps: [2] },
		}),
		false,
	);
	assert.equal(
		sameProjection(saved, { ...restored, graph: { ...graph, nodes: [] } }),
		false,
	);
});

test("wire eligibility alone cannot fail rollback but a changed binding does", async () => {
	const { sameProjection } = await import("./project.mjs");
	const state = (source, compatibleSources) => ({
		graph: {
			nodes: [
				{ inputs: [{ id: "self", binding: { source }, compatibleSources }] },
			],
		},
	});
	assert.equal(
		sameProjection(state("a", ["a", "b"]), state("a", undefined)),
		true,
	);
	assert.equal(
		sameProjection(state("a", ["a", "b"]), state("b", ["a", "b"])),
		false,
	);
});
test("controls refresh when a late descriptor arrives and only for an installed revision", async () => {
	const { controlRefresh } = await import("./project.mjs");
	let receive;
	const session = {
		snapshot: { entries: [] },
		on: (_, fn) => {
			receive = fn;
		},
	};
	const graph = { revision: 3, nodes: [{}] };
	const controls = controlRefresh(session, (g) => {
		g.nodes[0].parameters = session.snapshot.entries[0];
	});
	controls.configure(graph);
	session.snapshot.entries.push({ key: "new" });
	receive();
	assert.equal(controls.status(graph, 2, false), undefined);
	assert.equal(controls.status(graph, 3, true), undefined);
	assert.deepEqual(controls.status(graph, 3, false).graph.nodes[0].parameters, {
		key: "new",
	});
	assert.equal(controls.status(graph, 3, false), undefined);
	// Late component groups change the version without a suggestion update.
	session.suggestionVersion = 1;
	assert.equal(controls.status(graph, 3, false).graph, graph);
	assert.equal(controls.status(graph, 3, false), undefined);
});

test("a negative integer from live choices passes the edit planner", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const current = { ...graph, capabilities: { editSource: true } };
	const [descriptor] = discoverMethods(session, current, {
		graphId: graph.graphId,
		revision: graph.revision,
		context: { kind: "append", producer },
	}).components;
	const [field] = await decodeCallWidgets(
		[
			[
				"range",
				{
					constructor: "Single_Choice",
					display: { constructor: "Always" },
					values: [{ value: "(-1)", label: "Last", parameters: [] }],
				},
			],
		],
		descriptor,
	);
	const value = field.editor.choices[0].value;
	const result = adapter.plan(session, current, {
		...edit,
		commands: [{ ...command, values: [value] }],
	});
	assert.equal(result.status, "ready");
	assert.equal(value, "-1");
});
