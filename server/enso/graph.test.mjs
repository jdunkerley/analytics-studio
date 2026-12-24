import assert from "node:assert/strict";
import test from "node:test";
import { discoverMethods } from "./discovery.mjs";
import { editSource, projectGraph, trackSource } from "./graph.mjs";

const real = {
	skip: process.env.ENSO_IDE_ROOT
		? false
		: "Set ENSO_IDE_ROOT to a compiled Enso checkout",
};
const code =
	'from Standard.Table import all\n\nmain =\n    trips = Table.new [["Station", ["East","West"]], ["Trips",[10,20]]]\n    first = trips.take 1\n    count = first.row_count\n    count\n';
const tablePlan = {
	callee: "Table.new",
	descriptor: { arguments: [{ label: "columns" }] },
};
const identity = { graphId: "test", revision: 4 };
test(
	"every execution gets an independent result identity without changing card IDs or text",
	real,
	async () => {
		const { executionSource } = await import("./graph.mjs");
		const original = await trackSource(code);
		const before = await projectGraph(original, identity);
		const results = new Set([before.resultId]);
		for (let i = 0; i < 3; i++) {
			const next = await executionSource(original);
			assert.equal(
				next.split("#### METADATA")[0],
				original.split("#### METADATA")[0],
			);
			const graph = await projectGraph(next, identity);
			assert.deepEqual(graph.nodes, before.nodes);
			results.add(graph.resultId);
		}
		assert.equal(results.size, 4);
	},
);
test("source scope follows unaliased Table imports", real, async () => {
	const original = await trackSource(code);
	assert.ok(
		(await projectGraph(original, identity)).imports?.includes(
			"Standard.Table.Table",
		),
	);
	const aliased = await editSource(original, {
		kind: "setSource",
		source: code
			.replace(
				"from Standard.Table import all",
				"import Standard.Table.Table as T",
			)
			.replace("Table.new", "T.new"),
	});
	assert.ok(
		!(await projectGraph(aliased, identity)).imports.includes(
			"Standard.Table.Table",
		),
	);
});

test(
	"real AST keeps expression IDs, typed receiver wires and unrelated metadata across reopen",
	real,
	async () => {
		const suffix = '{"ide":{"node":{}}}';
		const source = await trackSource(
			`${code}\n\n\n#### METADATA ####\n[]\n${suffix}`,
		);
		assert.ok(source.startsWith(code));
		assert.ok(source.endsWith(suffix));
		const graph = await projectGraph(source, identity);
		assert.deepEqual(
			graph.nodes.map((n) => n.name),
			["trips", "first", "count"],
		);
		const ids = graph.nodes.map((n) => n.id);
		assert.equal(new Set(ids).size, 3);
		const types = new Map(
			ids.map((id, i) => [id, [i === 2 ? "Integer" : "Table"]]),
		);
		const reopened = await projectGraph(await trackSource(source), {
			...identity,
			types,
		});
		assert.deepEqual(
			reopened.nodes.map((n) => n.id),
			ids,
		);
		assert.equal(reopened.nodes[2].outputs[0].type, "Integer");
		for (let i = 1; i <= 2; i++) {
			const port = reopened.nodes[i].inputs[0];
			assert.equal(port.type, "Table");
			assert.equal(port.role, "primary");
			assert.deepEqual(port.binding, {
				kind: "connection",
				source: { nodeId: ids[i - 1], portId: "result" },
			});
		}
	},
);
test("requires configured upstream tooling without attempting a fallback", async () => {
	const root = process.env.ENSO_IDE_ROOT;
	try {
		delete process.env.ENSO_IDE_ROOT;
		await assert.rejects(projectGraph(code, identity), /ENSO_IDE_ROOT/);
	} finally {
		if (root !== undefined) process.env.ENSO_IDE_ROOT = root;
	}
});
test(
	"reading untracked assignments cannot silently generate new expression identities",
	real,
	async () => {
		await assert.rejects(projectGraph(code, identity), /identity/);
	},
);
test("a direct alias preserves its input connection", real, async () => {
	const source = await trackSource(
		"main =\n    value = 4\n    result = value\n    result\n",
	);
	const { nodes } = await projectGraph(source, identity);
	assert.equal(nodes[1].inputs[0]?.binding.source.nodeId, nodes[0].id);
});

test(
	"member calls map to exact UTF16 expression and binding ranges",
	real,
	async () => {
		const source = await trackSource(code.replace("East", "🚲"));
		const { nodes } = await projectGraph(source, identity);
		for (const [i, call] of [
			[1, "take 1"],
			[2, "row_count"],
		]) {
			const node = nodes[i];
			assert.deepEqual(node.member, { argument: "self", call });
			assert.equal(
				source.slice(node.range.from, node.range.to),
				node.expression,
			);
			assert.equal(
				source.slice(node.bindingOffset, node.bindingOffset + node.name.length),
				node.name,
			);
		}
	},
);

test(
	"rename only bound identifiers, retaining comments, strings, method names and IDs",
	real,
	async () => {
		const initial = code
			.replace("East", "trips")
			.replace("trips.take 1", "trips.trips 1 # trips");
		const before = await trackSource(initial);
		const { nodes } = await projectGraph(before, identity);
		const command = { kind: "rename", nodeId: nodes[0].id, name: "rides" };
		const after = await editSource(before, command);
		assert.ok(
			after.startsWith(
				initial
					.replace("trips =", "rides =")
					.replace("trips.trips", "rides.trips"),
			),
		);
		assert.deepEqual(
			(await projectGraph(after, identity)).nodes.map((n) => n.id),
			nodes.map((n) => n.id),
		);
		await assert.rejects(
			editSource(before, { ...command, name: "first" }),
			/exists/,
		);
	},
);

test(
	"expression changes preserve all card IDs and rewire the receiver",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		const after = await editSource(before, {
			kind: "setExpression",
			nodeId: nodes[2].id,
			expression: "trips.row_count",
		});
		assert.ok(
			after.startsWith(code.replace("first.row_count", "trips.row_count")),
		);
		const graph = await projectGraph(after, identity);
		assert.deepEqual(
			graph.nodes.map((n) => n.id),
			nodes.map((n) => n.id),
		);
		assert.equal(graph.nodes[2].inputs[0].binding.source.nodeId, nodes[0].id);
	},
);

test(
	"Code edits keep IDs for unchanged bindings and preserve metadata",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		const source = code.replace("take 1", "take 3");
		const after = await editSource(before, { kind: "setSource", source });
		assert.ok(after.startsWith(source));
		assert.ok(after.endsWith('{"ide":{"node":{}}}'));
		assert.deepEqual(
			(await projectGraph(after, identity)).nodes.map((n) => n.id),
			nodes.map((n) => n.id),
		);
	},
);

test(
	"create inserts Table.new before the result and keeps existing IDs",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		const values = ['[["Age", [21, 22]]]'];
		const after = await editSource(
			before,
			{
				kind: "create",
				name: "ages",
				values,
			},
			tablePlan,
		);
		assert.ok(
			after.startsWith(
				code.replace(
					"    count\n",
					`    ages = Table.new ${values[0]}\n    count\n`,
				),
			),
		);
		const graph = await projectGraph(after, identity);
		assert.deepEqual(graph.nodes.slice(0, 3), nodes);
		assert.deepEqual(graph.nodes[3].inputs, []);
	},
);

test("Code rename retains a unique expression ID", real, async () => {
	const before = await trackSource(code);
	const source = code.replaceAll("trips", "rides");
	const after = await editSource(before, { kind: "setSource", source });
	const { nodes } = await projectGraph(before, identity);
	assert.deepEqual(
		(await projectGraph(after, identity)).nodes.map((n) => n.id),
		nodes.map((n) => n.id),
	);
});

test(
	"reject invalid, ambiguous and unrepresentable drafts before evaluation",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		for (const expression of [
			"trips +",
			'"broken',
			"first.take 1",
			"count.take 2",
			"x -> x",
			"trips.take (trips.take 1)",
			"trips.",
			"(",
		]) {
			await assert.rejects(
				editSource(before, {
					kind: "setSource",
					source: code.replace("trips.take 1", expression),
				}),
				undefined,
				expression,
			);
			await assert.rejects(
				editSource(before, {
					kind: "setExpression",
					nodeId: nodes[1].id,
					expression,
				}),
				undefined,
				expression,
			);
		}
		for (const source of [
			before,
			code.replace("first =", "trips ="),
			code.replace("main =", "main trips ="),
			code.replace("    count\n", ""),
		]) {
			await assert.rejects(editSource(before, { kind: "setSource", source }));
		}
		for (const value of ["[trips]", "[] []", "[", "[]\n    evil = 1"]) {
			await assert.rejects(
				editSource(
					before,
					{ kind: "create", name: "ages", values: [value] },
					tablePlan,
				),
			);
		}
	},
);
test(
	"direct argument feeds have distinct wires, offsets and rename tracking",
	real,
	async () => {
		const before = await trackSource(code);
		const source = code.replace("first.row_count", "trips.zip right=first");
		const changed = await editSource(before, { kind: "setSource", source });
		const { nodes } = await projectGraph(changed, identity);
		assert.deepEqual(
			nodes[2].inputs.map((i) => [
				i.id,
				i.binding.source.nodeId,
				i.offset ?? 0,
			]),
			[
				["self", nodes[0].id, 0],
				["right", nodes[1].id, 16],
			],
		);
		const renamed = await editSource(changed, {
			kind: "rename",
			nodeId: nodes[1].id,
			name: "other",
		});
		assert.match(renamed, /trips.zip right=other/);
	},
);
test(
	"build discovered calls and edit optional parameters without changing identity",
	real,
	async () => {
		const before = await trackSource(code);
		const spec = {
			callee: "trips.zip",
			descriptor: {
				arguments: [
					{ label: "right", editor: "feed" },
					{ label: "keep_unmatched" },
					{ label: "right_prefix", editor: "text" },
				],
			},
		};
		const prefix = "a\"b'c";
		const after = await editSource(
			before,
			{
				kind: "create",
				name: "pair",
				values: ["first", "", JSON.stringify(prefix)],
			},
			spec,
		);
		const node = (await projectGraph(after, identity)).nodes.at(-1);
		assert.match(node.expression, /^trips.zip right=first right_prefix=/);
		assert.equal(node.call.args[1].text, prefix);
		const updated = await editSource(
			after,
			{ kind: "configure", nodeId: node.id, values: ["first", "False", ""] },
			spec,
		);
		const changed = (await projectGraph(updated, identity)).nodes.at(-1);
		assert.equal(changed.id, node.id);
		assert.equal(
			changed.expression,
			"trips.zip right=first keep_unmatched=False",
		);
	},
);

test("grouped operands stay inside a discovered call", real, async () => {
	const before = await trackSource(code);
	const after = await editSource(
		before,
		{ kind: "create", name: "more", values: ["(1) + 1"] },
		{ callee: "trips.take", descriptor: { arguments: [{ label: "range" }] } },
	);
	assert.equal(
		(await projectGraph(after, identity)).nodes.at(-1).expression,
		"trips.take ((1) + 1)",
	);
});

test(
	"autoscoped tags stay selectable, with compound arguments grouped",
	real,
	async () => {
		const before = await trackSource(code);
		for (const [value, expected] of [
			["..Ascending", "..Ascending"],
			["..Last 2", "(..Last 2)"],
		]) {
			const after = await editSource(
				before,
				{ kind: "create", name: "more", values: [value] },
				{
					callee: "trips.sort",
					descriptor: { arguments: [{ label: "order" }] },
				},
			);
			assert.equal(
				(await projectGraph(after, identity)).nodes.at(-1).call.args[0].code,
				expected,
			);
		}
	},
);

test(
	"editing another option preserves a multiline argument from Code",
	real,
	async () => {
		const arg = '"""\n        first\n        second';
		const before = await trackSource(
			code.replace("trips.take 1", "trips.choose items=" + arg),
		);
		const node = (await projectGraph(before, identity)).nodes[1];
		assert.equal(node.call.args[0].code, arg);
		const plan = {
			callee: "trips.choose",
			descriptor: {
				arguments: [{ label: "flag" }, { label: "items" }],
				defaults: ["", arg],
			},
		};
		const updated = await editSource(
			before,
			{ kind: "configure", nodeId: node.id, values: ["True", arg] },
			plan,
		);
		const next = (await projectGraph(updated, identity)).nodes[1];
		assert.equal(next.call.args[1].code, arg);
		assert.equal(next.call.args[0].code, "True");
		const later = await editSource(
			before,
			{ kind: "configure", nodeId: node.id, values: [arg, "True"] },
			{
				callee: "trips.choose",
				descriptor: {
					arguments: [{ label: "items" }, { label: "flag" }],
					defaults: [arg, ""],
				},
			},
		);
		const call = (await projectGraph(later, identity)).nodes[1].call;
		assert.equal(call.args.find((a) => a.name === "items").code, arg);
		assert.equal(call.args.find((a) => a.name === "flag").code, "True");
	},
);

test("typed values generate grouped Enso literals", real, async () => {
	const before = await trackSource(code);
	for (const [widget, value, expected] of [
		["date", "2025-02-03", "(Date.new 2025 2 3)"],
		["time", "12:34:05.010", "(Time_Of_Day.new 12 34 5 10)"],
		["datetime", "2025-02-03T12:34", "(Date_Time.new 2025 2 3 12 34 0 0)"],
		["boolean", "boolean:false", "False"],
	]) {
		const after = await editSource(
			before,
			{ kind: "create", name: "more", values: [value] },
			{
				callee: "trips.choose",
				descriptor: { arguments: [{ label: "value", widget }] },
			},
		);
		assert.equal(
			(await projectGraph(after, identity)).nodes.at(-1).call.args[0].code,
			expected,
		);
	}
});

test(
	"restricted configuration keeps its validated take plan during preparation",
	real,
	async () => {
		const { prepareEdit } = await import("./project.mjs");
		const source = await trackSource(code);
		const before = await projectGraph(source, identity);
		const check = {
			callee: "trips.take",
			descriptor: {
				arguments: [{ label: "range", widget: "integer", optional: true }],
				defaults: ["1"],
			},
		};
		const result = await prepareEdit(
			source,
			{ kind: "configure", nodeId: before.nodes[1].id, values: ["2"] },
			check,
			false,
		);
		assert.equal(result.status, "ready", result.message);
		assert.match(result.content, /trips\.take 2/);
	},
);

test(
	"creation cannot capture a reference in the final result",
	real,
	async () => {
		const source = await trackSource(
			code.replace("    count\n", "    helper count\n"),
		);
		await assert.rejects(
			editSource(
				source,
				{ kind: "create", name: "helper", values: ["[]"] },
				tablePlan,
			),
			/result/,
		);
	},
);
test("derive unaliased module paths from imports", real, async () => {
	const { imports } = await projectGraph(
		await trackSource(
			"import Standard.Base.Data.Vector\nfrom Standard.Base.Data import Map\n" +
				code,
		),
		identity,
	);
	assert.ok(imports.includes("Standard.Base.Data.Vector"));
	assert.ok(imports.includes("Standard.Base.Data.Map"));
});

test(
	"wire edits preserve card IDs, argument syntax and unrelated text",
	real,
	async () => {
		const { plan } = await import("./commands.mjs");
		for (const label of ["right=", ""]) {
			const original = await trackSource(
				code.replace(
					"    count = first.row_count",
					"    pair = trips.zip " +
						label +
						'first right_prefix="first" # trips' +
						"\n    count = first.row_count",
				),
			);
			const table = "Standard.Table.Table.Table";
			const initial = await projectGraph(original, identity);
			const types = new Map(
				initial.nodes.slice(0, 3).map((n) => [n.id, [table]]),
			);
			const graph = await projectGraph(original, { ...identity, types });
			graph.capabilities = { editSource: true, connect: true };
			const [trips, first, pair, count] = graph.nodes;
			const { discoverMethods, wireSources } = await import("./discovery.mjs");

			const snapshot = {
				entries: [
					{
						suggestion: {
							type: "method",
							module: "Standard.Table.Table",
							selfType: table,
							name: "zip",
							returnType: table,
							arguments: [
								{ name: "right", reprType: table },
								{
									name: "right_prefix",
									reprType: "Standard.Base.Data.Text.Text",
								},
							],
						},
					},
				],
			};
			const result = discoverMethods({ snapshot }, graph, {
				...identity,
				context: {
					kind: "append",
					producer: pair.inputs[0].binding.source,
					configureNodeId: pair.id,
				},
			});
			assert.equal(result.kind, "components");
			wireSources(snapshot, graph)(pair, result.components[0]);
			assert.equal(
				result.components[0].arguments[0].portId,
				label ? "right" : "#1",
			);
			const ref = (node, portId = "self") => ({ nodeId: node.id, portId });
			const swap = {
				kind: "swapInputs",
				first: ref(pair),
				second: ref(pair, label ? "right" : "#1"),
			};
			const set = {
				kind: "setInput",
				target: ref(count),
				binding: { kind: "connection", source: ref(trips, "result") },
			};
			if (!label) {
				for (const stale of [{}, { snapshot: { entries: [] } }]) {
					for (const command of [
						swap,
						{ ...swap, first: swap.second, second: swap.first },
						{ ...set, target: swap.second },
					]) {
						assert.equal(
							plan(stale, graph, {
								graphId: "test",
								baseRevision: 4,
								commands: [command],
							}).status,
							"rejected",
						);
					}
				}
			}
			for (const command of [swap, set]) {
				const check = plan({ snapshot }, graph, {
					graphId: "test",
					baseRevision: 4,
					commands: [command],
				});
				assert.equal(check.status, "ready");
				const result = await editSource(original, command, check);
				const next = await projectGraph(result, identity);
				assert.deepEqual(
					next.nodes.map((n) => n.id),
					[trips.id, first.id, pair.id, count.id],
				);
				const expected =
					command === swap
						? original.replace(
								"trips.zip " + label + "first",
								"first.zip " + label + "trips",
							)
						: original.replace("first.row_count", "trips.row_count");
				assert.equal(
					result.split("#### METADATA")[0],
					expected.split("#### METADATA")[0],
				);
			}
		}
	},
);

test(
	"replace a Text feed with quoted text through discovery and the AST writer",
	real,
	async () => {
		const { discoverMethods } = await import("./discovery.mjs");
		const table = "Standard.Table.Table.Table",
			text = "Standard.Base.Data.Text.Text";
		const before = await trackSource(
			code.replace(
				"    first = trips.take 1",
				'    prefix = "old"\n    first = trips.combine prefix',
			),
		);
		const nodes = (await projectGraph(before, identity)).nodes.map((n) => ({
			...n,
			outputs: [{ id: "result", type: n.name === "prefix" ? text : table }],
		}));
		const graph = { ...identity, nodes, capabilities: { editSource: true } };
		const producer = { nodeId: nodes[0].id, portId: "result" };
		const suggestion = {
			module: "Standard.Table.Table",
			type: "method",
			name: "combine",
			selfType: table,
			returnType: table,
			arguments: [{ name: "prefix", reprType: text }],
		};
		const [descriptor] = discoverMethods(
			{ snapshot: { entries: [{ suggestion }] } },
			graph,
			{
				...identity,
				context: { kind: "append", producer, configureNodeId: nodes[2].id },
			},
		).components;
		assert.deepEqual(descriptor.defaults, ["prefix"]);
		assert.equal(descriptor.arguments[0].editor, "text");
		const replacement = 'C:\\folder\\a"b';
		const after = await editSource(
			before,
			{
				kind: "configure",
				nodeId: nodes[2].id,
				values: [JSON.stringify(replacement)],
			},
			{ callee: "trips.combine", descriptor },
		);
		assert.equal(
			(await projectGraph(after, identity)).nodes[2].call.args[0].text,
			replacement,
		);
	},
);

test(
	"explicit imports and aliases reserve short source names",
	real,
	async () => {
		const module = "Standard.Base.Data";
		const snapshot = {
			entries: [
				{ type: "module", module, reexport: "Standard.Base.Main" },
				{
					type: "module",
					module: "Other.Library.Data",
					reexport: "Other.Library",
				},
				{
					type: "method",
					module,
					selfType: module,
					name: "read",
					isStatic: true,
					arguments: [],
				},
			].map((suggestion, id) => ({ id, suggestion })),
		};
		// Naming the library does not bring back what its wildcard hides.
		for (const [imports, offered] of [
			["from Standard.Base import all", true],
			[
				"import Standard.Base\nfrom Standard.Base import all hiding Data",
				false,
			],
			["import Standard.Base", false],
		]) {
			const g = await projectGraph(
				await trackSource(imports + "\n" + code),
				identity,
			);
			g.capabilities = { editSource: true, createSource: true };
			const { components } = discoverMethods({ snapshot }, g, {
				...identity,
				context: { kind: "source" },
			});
			assert.equal(components.length === 1, offered, imports);
		}
		for (const [extra, collision] of [
			["import Other.Tools as Data", true],
			["from Other.Library import Table, Data", true],
			["import Other.Data", true],
			["import Other.Data as OtherData", false],
			["import Standard.Base.Data", false],
			["from Other.Library import all", true],
			["from Other.Library import all hiding Data", false],
			["from Other.Library import all hiding Table, Data", false],
			["from Other.Library import all hiding Table", true],
		]) {
			const g = await projectGraph(
				await trackSource(
					"from Standard.Base import all\n" + extra + "\n" + code,
				),
				identity,
			);
			g.capabilities = { editSource: true, createSource: true };
			const [d] = discoverMethods({ snapshot }, g, {
				...identity,
				context: { kind: "source" },
			}).components;
			assert.equal(!!d.unavailable, collision, extra);
		}
	},
);

test(
	"expression choices retain labels after source editing and rediscovery",
	real,
	async () => {
		const { decodeCallWidgets } = await import("./widgets.mjs");
		const type = "Standard.Table.Table.Table";
		const db = {
			snapshot: {
				entries: [
					{
						id: 1,
						suggestion: {
							type: "method",
							module: "Standard.Table.Table",
							selfType: type,
							name: "filter",
							arguments: [
								{ name: "self", reprType: type },
								{ name: "condition", reprType: "Condition" },
							],
						},
					},
				],
			},
		};
		const before = await trackSource(code);
		async function discover(source) {
			const graph = await projectGraph(source, identity);
			graph.capabilities = { editSource: true };
			graph.nodes[0].outputs[0].type = type;
			const producer = { nodeId: graph.nodes[0].id, portId: "result" };
			return discoverMethods(db, graph, {
				...identity,
				context: {
					kind: "append",
					producer,
					configureNodeId: graph.nodes.find((n) => n.name === "filtered")?.id,
				},
			}).components[0];
		}
		const descriptor = await discover(before);
		const raw = [
			[
				"condition",
				{
					constructor: "Single_Choice",
					display: { constructor: "Always" },
					values: [
						{ value: "..Greater 10", label: "Over ten", parameters: [] },
					],
				},
			],
		];
		const [field] = await decodeCallWidgets(raw, descriptor);
		const after = await editSource(
			before,
			{
				kind: "create",
				name: "filtered",
				values: [field.editor.choices[0].value],
			},
			{ callee: "trips.filter", descriptor },
		);
		const confirmed = await discover(after);
		assert.equal(confirmed.defaults[0], "(..Greater 10)");
		const [refreshed] = await decodeCallWidgets(raw, confirmed);
		assert.equal(
			refreshed.editor.choices.find((o) => o.value === confirmed.defaults[0])
				?.label,
			"Over ten",
		);
	},
);

test(
	"expression choices follow recursive writer validation",
	real,
	async () => {
		const { decodeCallWidgets } = await import("./widgets.mjs");
		const before = await trackSource(code);
		const graph = await projectGraph(before, identity);
		const bindings = new Set(graph.nodes.map((n) => n.name));
		bindings.add("filtered");
		const descriptor = {
			arguments: [{ label: "condition", editor: "expression" }],
		};
		const values = [
			"..Greater filtered",
			"..Greater first",
			"x -> x",
			'"broken',
			"trips +",
			"trips.",
			"(",
			"..Greater 10",
			"..Equal",
		].map((value) => ({ value, label: value, parameters: [] }));
		const [field] = await decodeCallWidgets(
			[
				[
					"condition",
					{
						constructor: "Single_Choice",
						display: { constructor: "Always" },
						values,
					},
				],
			],
			descriptor,
			bindings,
		);
		const choices = field.editor.choices;
		assert.deepEqual(
			choices.map((o) => o.label),
			["..Greater 10", "..Equal"],
		);
		for (const option of values) {
			const choice = choices.find((o) => o.label === option.label);
			const write = editSource(
				before,
				{
					kind: "create",
					name: "filtered",
					values: [choice?.value ?? option.value],
				},
				{ callee: "trips.filter", descriptor },
			);
			if (choice) await write;
			else await assert.rejects(write);
		}
	},
);

test(
	"blank project accepts the first source and preserves the result on replay",
	real,
	async () => {
		const { executionSource } = await import("./graph.mjs");
		const initial = await trackSource(
			"from Standard.Base import all\nfrom Standard.Table import all\n\nmain =\n    Nothing\n",
		);
		const empty = await projectGraph(await executionSource(initial), identity);
		assert.deepEqual(empty.nodes, []);
		assert.ok(empty.resultId);
		const added = await editSource(
			initial,
			{ kind: "create", name: "ages", values: ['[["Age", [21, 22]]]'] },
			tablePlan,
		);
		assert.deepEqual(
			(await projectGraph(added, identity)).nodes.map((n) => n.name),
			["ages"],
		);
		assert.match(added, /ages = Table.new .*\n {4}Nothing/);
	},
);
