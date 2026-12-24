import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { methodPointer, methods } from "./discovery.mjs";
import { decodeWidgets, widgetRequest } from "./widgets.mjs";

// Replies from Widget_Query.resolve_call in a newer engine, with some choices
// removed. The table has the columns Trips, Station's and When.
const replies = JSON.parse(
	await readFile(new URL("widget-query.fixture.json", import.meta.url), "utf8"),
);
const named = (list, name) => list.find((a) => a.name === name);
const labels = (editor) => editor.choices.map((c) => c.label);
const values = (editor) => editor.choices.map((c) => c.value);
const parameter = (editor, value, name) =>
	named(editor.choices.find((c) => c.value === value).parameters, name).editor;

test("newer column pickers offer the real columns of the subject", () => {
	const filter = decodeWidgets(replies.filter);
	const column = named(filter, "column");
	assert.deepEqual(column.dependencies, ["self"]);
	assert.deepEqual(labels(column.editor), [
		"<Expression>",
		"Trips",
		"Station's",
		"When",
	]);
	assert.deepEqual(values(column.editor), [
		"(expr '[Trips]')",
		"'Trips'",
		"'Station\\'s'",
		"'When'",
	]);
	const equal = parameter(named(filter, "filter").editor, "..Equal", "to");
	assert.equal(labels(equal)[0], "<Text Value>");
	assert.deepEqual(values(equal).slice(-2), [
		"(..Name 'Station\\'s')",
		"(..Name 'When')",
	]);
});

test("newer pickers respect column kinds and special choices", () => {
	const on = named(decodeWidgets(replies.join), "on").editor;
	assert.equal(on.kind, "list");
	assert.deepEqual(labels(parameter(on.item, "..Equals", "left")), [
		"Trips",
		"Station's",
		"When",
	]);
	assert.deepEqual(labels(parameter(on.item, "..Equals_Ignore_Case", "left")), [
		"Station's",
	]);
	const [select] = decodeWidgets(replies.select);
	assert.equal(select.editor.kind, "multiple");
	assert.deepEqual(values(select.editor).slice(0, 2), [
		"regex",
		"(..By_Type ..Integer)",
	]);
	assert.equal(select.editor.choices.length, 5);
	const [order] = decodeWidgets(replies.order);
	assert.equal(order.editor.kind, "list");
	assert.equal(order.editor.itemDefault, "(..Name 'Trips')");
	assert.deepEqual(labels(parameter(order.editor.item, "..Name", "name")), [
		"Trips",
		"Station's",
		"When",
	]);
	assert.equal(parameter(order.editor.item, "..Index", "index").kind, "number");
	const aggregate = decodeWidgets(replies.aggregate);
	assert.equal(named(aggregate, "group_by").editor.kind, "multiple");
	const sum = parameter(
		named(aggregate, "columns").editor.item,
		"..Sum",
		"column",
	);
	assert.deepEqual(labels(sum), ["<Expression>", "Trips"]);
});

test("newer pickers read other tables and fall back when one is missing", () => {
	const picker = (type, extra = {}) => ({
		widget: { constructor: type, kinds: [], from: "right", ...extra },
	});
	const query = (columns) =>
		decodeWidgets({
			arguments: [
				["name", picker("Column_Name")],
				["names", picker("Column_Names", { regex: true })],
				["plain", picker("Column_Names")],
				["vector", picker("Column_Vector")],
				["order", picker("Order_By", { name_only: true })],
				["next", { widget: { constructor: "Text_Input" } }],
			],
			columns,
		}).map((a) => a.editor);
	const right = {
		names: ["Region", "a`b]\n"],
		kinds: ["Textual", "Future_Kind"],
		type_names: ["Char", ""],
	};
	const [name, names, plain, vector, order] = query({ right });
	assert.deepEqual(values(name), ["'Region'", "'a\\`b]\\n'"]);
	assert.deepEqual(values(names), ["regex", ...values(name)]);
	assert.deepEqual(values(plain), values(name));
	assert.equal(vector.itemDefault, "'Region'");
	assert.deepEqual(values(order.item)[0], "(..Name 'Region')");
	for (const columns of [
		undefined,
		{},
		{ right: null },
		{ right: { names: 1 } },
	]) {
		const editors = query(columns);
		assert.equal(editors[0].kind, "text");
		assert.deepEqual(values(editors[1]), ["regex"]);
		assert.equal(editors[2].kind, "text");
		assert.equal(editors[3].item.kind, "text");
		assert.equal(editors[4].itemDefault, "''");
		assert.equal(editors[5].kind, "text");
	}
});

test("a control Studio lacks keeps the basic editor without an error", () => {
	for (const type of ["Date_Input", "Union", "Regex_Input", "Newer_One"])
		assert.deepEqual(
			decodeWidgets({ arguments: [["a", { widget: { constructor: type } }]] }),
			[{ name: "a", editor: null }],
		);
	const [broken] = decodeWidgets({ arguments: [["a", { widget: {} }]] });
	assert.ok(broken.message);
});

test("newer column names honour ordering, special characters and their own choices", () => {
	const pick = (
		columns,
		extra = [{ value: "1", label: "One", parameters: [] }],
	) =>
		decodeWidgets({
			arguments: [
				[
					"a",
					{
						widget: {
							constructor: "Column_Name",
							kinds: [],
							from: null,
							expression: true,
							columns_first: true,
							extra,
						},
					},
				],
			],
			columns,
		})[0];
	assert.deepEqual(values(pick({ "": { names: ["a]b"] } }).editor), [
		"'a]b'",
		"1",
		"(expr '[a]]b]')",
	]);
	assert.deepEqual(values(pick({}).editor), ["1"]);
	const broken = [{ label: "broken" }];
	assert.ok(pick({}, broken).message);
	assert.ok(pick({ "": { names: [] } }, broken).message);
	// The table's columns are still worth offering.
	for (const extra of [broken, {}, "broken"])
		assert.deepEqual(values(pick({ "": { names: ["a"] } }, extra).editor), [
			"'a'",
			"(expr '[a]')",
		]);
	assert.ok(pick({}, {}).message);
});

test("an empty group is a valid list with nothing to choose", () => {
	const widget = {
		constructor: "Single_Choice",
		values: [{ label: "Group", value: [] }],
	};
	assert.deepEqual(decodeWidgets([["a", widget]]), [
		{ name: "a", editor: { kind: "single", choices: [] } },
	]);
});

test("one broken choice leaves the others", () => {
	const widget = {
		constructor: "Single_Choice",
		values: [{ label: "bad" }, { value: "'ok'", label: "ok", parameters: [] }],
	};
	assert.deepEqual(values(decodeWidgets([["a", widget]])[0].editor), ["'ok'"]);
});

test("legacy annotations preserve dynamic column labels, expressions and nested vector arguments", () => {
	const column = {
		constructor: "Single_Choice",
		display: { constructor: "Always" },
		values: [{ label: "Station", value: "'Station'", parameters: [] }],
	};
	const answer = decodeWidgets([
		["column", column],
		[
			"on",
			{
				constructor: "Vector_Editor",
				item_default: "..Equal",
				item_editor: {
					constructor: "Single_Choice",
					values: [
						{ value: "..Equal", label: null, parameters: [["left", column]] },
					],
				},
			},
		],
		["right", null],
	]);
	assert.deepEqual(answer[0], {
		name: "column",
		editor: {
			kind: "single",
			display: "always",
			choices: [{ label: "Station", value: "'Station'", parameters: [] }],
		},
	});
	assert.equal(answer[1].editor.itemDefault, "..Equal");
	assert.deepEqual(answer[1].editor.item.choices[0].parameters, [
		{ ...answer[0], name: "left" },
	]);
	assert.deepEqual(answer[2], { name: "right", editor: null });
});

test("resolver errors and malformed editors stay local and preserve search dependencies", () => {
	const result = decodeWidgets({
		arguments: [
			["bad", { widget: { constructor: "Single_Choice", values: [{}] } }],
			[
				"missing",
				{ error: { step: "resolve", message: "Waiting for a table" } },
			],
			[
				"right",
				{
					widget: null,
					unavailable: { dependency: "left", message: "Fix left" },
				},
			],
			[
				"key",
				{
					widget: { constructor: "Text_Input", label: "Key" },
					resolver: { dependencies: ["right"], searchable: true },
				},
			],
		],
	});
	assert.ok(result[0].message);
	assert.equal(result[1].message, "Waiting for a table");
	assert.equal(result[2].message, "Fix left");
	assert.deepEqual(result[3], {
		name: "key",
		editor: { kind: "text", label: "Key" },
		dependencies: ["right"],
		searchable: true,
	});
});

test("file constraints follow annotations or a declared File alternative, never a parameter spelling", () => {
	const open = {
		constructor: "File_Browse",
		action: "Open",
		file_types: [
			{ label: "Data", extensions: [{ label: "CSV", extensions: ["csv"] }] },
		],
	};
	const input = { constructor: "Text_Input" };
	const results = decodeWidgets(
		[
			["input", open],
			["path", input],
			["source", input],
			["out", { ...open, action: "Save" }],
			["file", null],
		],
		new Map([
			["path", "Text"],
			[
				"source",
				"Standard.Base.Data.Text.Text | Standard.Base.System.File.File",
			],
			["file", "Text | File"],
		]),
	);
	assert.deepEqual(results[0].editor, { kind: "file", extensions: ["csv"] });
	assert.equal(results[1].editor.kind, "text");
	assert.equal(results[2].editor.kind, "file");
	assert.equal(results[3].editor, null);
	assert.equal(results[4].editor, null);
});

test("grouped choices keep their own native value and their group path", () => {
	const [a] = decodeWidgets([
		[
			"filter",
			{
				constructor: "Single_Choice",
				values: [
					{
						label: "Comparisons",
						value: [{ value: "..Greater", label: "Greater", parameters: [] }],
					},
				],
			},
		],
	]);
	assert.deepEqual(a.editor.choices, [
		{
			label: "Greater",
			value: "..Greater",
			groups: ["Comparisons"],
			parameters: [],
		},
	]);
});

function discoveredJoin() {
	const suggestion = {
		type: "method",
		module: "Demo.T",
		selfType: "Demo.T.T",
		name: "join",
		isStatic: false,
		arguments: [
			{ name: "self", reprType: "Demo.T.T" },
			{ name: "on", reprType: "Text" },
		],
	};
	const [descriptor] = methods(
		{ entries: [{ id: 0, suggestion }] },
		{ modules: [suggestion.module], receivers: [suggestion.selfType] },
	);
	return { ...descriptor, aliases: ["alias"] };
}
test("method identity survives discovery and alias changes but stays off the wire", () => {
	const d = discoveredJoin();
	assert.deepEqual(d[methodPointer], {
		module: "Demo.T",
		definedOnType: "Demo.T.T",
	});
	assert.equal(JSON.parse(JSON.stringify(d)).methodPointer, undefined);
});
test("widget requests serialize the trusted pointer and dependency IDs for both protocols", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const d = discoveredJoin();
	const ids = { right: crypto.randomUUID() };
	const legacy = await widgetRequest(d, { ids });
	assert.equal(legacy.positionalArgumentsExpressions[0], ".join");
	assert.ok(legacy.positionalArgumentsExpressions[2].includes(ids.right));
	const modern = await widgetRequest(d, {
		modern: true,
		ids,
		search: "Station",
	});
	assert.equal(modern.expression.name, "resolve_call");
	assert.equal(
		modern.visualizationModule,
		"Standard.Base.Metadata.Widget_Query",
	);
	assert.deepEqual(modern.positionalArgumentsExpressions.slice(0, 3), [
		"'Demo.T'",
		"'Demo.T.T'",
		"'join'",
	]);
	assert.equal(modern.positionalArgumentsExpressions[6], "'Station'");
	assert.equal(modern.positionalArgumentsExpressions[5], "False");
	const source = await widgetRequest(
		{ ...d, receiverType: undefined },
		{ modern: true, typeDefaults: { on: "Demo.Key" }, revision: "r1" },
	);
	assert.equal(source.positionalArgumentsExpressions[5], "True");
	assert.ok(source.positionalArgumentsExpressions[7].includes("Demo.Key"));
	assert.equal(source.positionalArgumentsExpressions[8], "'r1'");
	await assert.rejects(widgetRequest({ ...d, name: "join x" }), /Unsupported/);
	// A descriptor that came back from the browser has lost its identity.
	for (const modern of [false, true])
		await assert.rejects(
			widgetRequest(JSON.parse(JSON.stringify(d)), { modern }),
			/Unsupported method/,
		);
});

test("a reloading or incomplete suggestion snapshot never pins legacy mode", async () => {
	const { widgetProtocol } = await import("./widgets.mjs");
	const session = { snapshot: undefined };
	const modern = widgetProtocol(session);
	assert.throws(() => modern(), /unavailable/);
	session.snapshot = { entries: [] };
	assert.equal(modern(), false);
	session.snapshot.entries.push({
		suggestion: {
			module: "Standard.Base.Metadata.Widget_Query",
			type: "method",
			name: "resolve_call",
		},
	});
	assert.equal(modern(), true);
	session.snapshot = undefined;
	assert.equal(modern(), true);
});

test("malformed tuples cannot erase neighbouring or nested editors", () => {
	const valid = ["left", { constructor: "Text_Input" }];
	const bad = [null, {}, ["missing"], [42, {}], "xx"];
	const result = decodeWidgets([
		valid,
		...bad,
		[
			"on",
			{
				constructor: "Single_Choice",
				values: [{ value: "..Equals", parameters: [...bad, valid] }],
			},
		],
	]);
	assert.equal(result.length, 2);
	assert.equal(result[0].editor.kind, "text");
	assert.deepEqual(result[1].editor.choices[0].parameters, [result[0]]);
});

test("modern annotations own the editor decision even for File unions", () => {
	const types = new Map([
		["input", "Text | File"],
		["out", "File"],
	]);
	const result = decodeWidgets(
		{
			arguments: [
				["input", { widget: { constructor: "Text_Input" } }],
				["out", { widget: null }],
			],
		},
		types,
	);
	assert.equal(result[0].editor.kind, "text");
	assert.equal(result[1].editor, null);
});
test("installed Metadata.enso omits action, while newer serializers use Open or Save", () => {
	const raw = {
		constructor: "File_Browse",
		existing_only: true,
		display: { constructor: "When_Modified" },
		file_types: [{ label: "All Files", extensions: ["*"] }],
	};
	const [open, save] = decodeWidgets([
		["in", raw],
		["out", { ...raw, existing_only: false }],
	]);
	assert.deepEqual(open.editor, {
		kind: "file",
		display: "modified",
		extensions: ["*"],
	});
	assert.deepEqual(save, { name: "out", editor: null });
});

test("only an explicit Open or confirmed legacy existing file can prompt for a file", () => {
	const file = { constructor: "File_Browse", file_types: [] };
	for (const legacy of [false, true]) {
		const read = (mode) => {
			const widget = { ...file, ...mode };
			return decodeWidgets(
				legacy ? [["file", widget]] : { arguments: [["file", { widget }]] },
			)[0];
		};
		for (const mode of [
			{},
			{ existing_only: "true" },
			{ existing_only: null },
			{ action: null, existing_only: true },
			{ action: "Save", existing_only: true },
			{ action: "Unknown" },
		]) {
			const arg = read(mode);
			assert.equal(arg.editor, null, JSON.stringify(mode));
			assert.equal(!!arg.message, mode.action !== "Save");
		}
		assert.equal(read({ action: "Open" }).editor.kind, "file");
		assert.equal(
			read({ existing_only: true }).editor?.kind,
			legacy ? "file" : undefined,
		);
	}
});

test("text widget options use the writer's JSON tokens and exclude expressions", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const values = [
		"'SKU'",
		'"A B"',
		"'a\\nb'",
		"''",
		"'a" + String.fromCharCode(96) + "x" + String.fromCharCode(96) + "'",
		"other",
	].map((value) => ({ value, label: value, parameters: [] }));
	const [field] = await decodeCallWidgets(
		[
			[
				"key",
				{
					constructor: "Single_Choice",
					display: { constructor: "Always" },
					values,
				},
			],
		],
		{ arguments: [{ label: "key", editor: "text", widget: "string" }] },
	);
	assert.deepEqual(
		field.editor.choices.map((o) => o.value),
		["SKU", "A B", "a\nb", ""].map((v) => JSON.stringify(v)),
	);
});

test("numeric choices round trip through validation and source generation", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const { literalCode, displayValue } = await import("./literals.mjs");
	for (const widget of ["integer", "float"]) {
		const arg = { label: "limit", widget, feeds: [] };
		const values = ["(-1)", "2", "(-1.5)", "..Other", "(Math.foo 2)"].map(
			(value) => ({ value, label: value, parameters: [] }),
		);
		const [field] = await decodeCallWidgets(
			[
				[
					"limit",
					{
						constructor: "Single_Choice",
						display: { constructor: "Always" },
						values,
					},
				],
			],
			{ arguments: [arg] },
		);
		const tokens = field.editor.choices.map((o) => o.value);
		assert.deepEqual(
			tokens,
			widget === "integer" ? ["-1", "2"] : ["-1", "2", "-1.5"],
		);
		for (const token of tokens)
			assert.equal(displayValue(arg, literalCode(arg, token)), token);
	}
});

test("filters unwritable expression choices without losing valid neighbours", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const values = [
		'"""\n        first\n        second',
		"[1] 2",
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
		{ arguments: [{ label: "condition", editor: "expression" }] },
	);
	assert.deepEqual(
		field.editor.choices.map((o) => o.value),
		["(..Greater 10)", "..Equal"],
	);
});

test("very wide tables cannot produce an unbounded reply", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const names = Array.from({ length: 5000 }, (_, i) => "Column number " + i);
	const labels = Array.from({ length: 17 }, (_, i) => "column" + i);
	const read = (names) =>
		decodeCallWidgets(
			{
				columns: { "": { names } },
				arguments: labels.map((label) => [
					label,
					{ widget: { constructor: "Column_Name" } },
				]),
			},
			{ arguments: labels.map((label) => ({ label, editor: "other" })) },
		);
	const wide = await read(names);
	assert.ok(JSON.stringify(wide).length < 2_100_000);
	assert.equal(wide[0].editor.choices.length, 5000);
	const last = wide.at(-1);
	assert.equal(last.name, "column16");
	assert.equal(last.editor, null);
	assert.match(last.message, /too many choices/i);
	assert.equal(last.retryable, false);
	// A thousand columns still offer every choice.
	const usual = await read(names.slice(0, 1000));
	assert.ok(usual.every((a) => a.editor.choices.length === 1000));
});

for (const hidden of ["Column_Names", "Column_Vector"])
	test(
		"a card cannot show " +
			hidden +
			" yet, so it never displaces single choices",
		async () => {
			const { decodeCallWidgets } = await import("./widgets.mjs");
			const names = Array.from(
				{ length: 9000 },
				(_, i) => "Column number " + i,
			);
			const lists = Array.from({ length: 17 }, (_, i) => "list" + i);
			const labels = [...lists, "column"];
			const fields = await decodeCallWidgets(
				{
					columns: { "": { names } },
					arguments: labels.map((label) => [
						label,
						{
							widget: {
								constructor: label === "column" ? "Column_Name" : hidden,
							},
						},
					]),
				},
				{ arguments: labels.map((label) => ({ label, editor: "other" })) },
			);
			assert.deepEqual(
				fields.map((f) => f.name),
				labels,
			);
			assert.equal(fields.at(-1).editor.choices.length, 9000);
			assert.equal(fields[16].editor, null);
			// Studio shows no control for these, so there is nothing to explain.
			assert.equal(fields[16].message, undefined);
		},
	);

test("nested operands reject hidden references and invalid syntax before offering a choice", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const options = {
		constructor: "Single_Choice",
		values: ["'SKU'", "orders", "[1] 2", "..Name 'Units'", "x -> x"].map(
			(value) => ({ label: value, value, parameters: [] }),
		),
	};
	const item = {
		constructor: "Single_Choice",
		values: [
			{
				label: "Equals",
				value: "..Equals",
				parameters: [
					["left", options],
					["right", options],
				],
			},
		],
	};
	const [field] = await decodeCallWidgets(
		[
			[
				"on",
				{ constructor: "Vector_Editor", item_default: "", item_editor: item },
			],
		],
		{ arguments: [{ label: "on", editor: "expression", feeds: ["orders"] }] },
		new Set(["orders"]),
	);
	for (const p of field.editor.item.choices[0].parameters)
		assert.deepEqual(
			p.editor.choices.map((o) => o.value),
			["'SKU'", "(..Name 'Units')"],
		);
});

test("a condition list too long to send explains itself on the card", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const columns = {
		constructor: "Single_Choice",
		values: Array.from({ length: 40000 }, (_, i) => ({
			label: "Column number " + i,
			value: "'Column number " + i + "'",
			parameters: [],
		})),
	};
	const item = {
		constructor: "Single_Choice",
		values: [
			{ label: "Equals", value: "..Equals", parameters: [["left", columns]] },
		],
	};
	const [field] = await decodeCallWidgets(
		[
			[
				"on",
				{ constructor: "Vector_Editor", item_default: "", item_editor: item },
			],
		],
		{ arguments: [{ label: "on", editor: "other" }] },
	);
	assert.equal(field.editor, null);
	assert.match(field.message, /too many choices/i);
});

test("columns repeated by a reply stop expanding at the reply limit", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	let expansions = 0;
	class Columns extends Array {
		map(...args) {
			expansions++;
			return Array.from(this).map(...args);
		}
	}
	const names = Columns.from({ length: 30000 }, (_, i) => "c" + i);
	const column = { constructor: "Column_Name" };
	const fields = await decodeCallWidgets(
		{
			columns: { "": { names }, small: { names: ["Units"] } },
			arguments: [
				[
					"condition",
					{
						widget: {
							constructor: "Single_Choice",
							values: Array.from({ length: 40 }, (_, i) => ({
								label: "Option " + i,
								value: "..Option_" + i,
								parameters: [["to", column]],
							})),
						},
					},
				],
				["column", { widget: { ...column, from: "small" } }],
			],
		},
		{
			arguments: ["condition", "column"].map((label) => ({
				label,
				editor: "other",
			})),
		},
	);
	// The second repeat is over the limit, so the other 38 never run.
	assert.equal(expansions, 1);
	// Offering only some of the options would hide the rest without a word.
	assert.equal(fields[0].editor, null);
	assert.match(fields[0].message, /too many choices/i);
	assert.equal(fields[0].retryable, false);
	assert.deepEqual(
		fields[1].editor.choices.map((c) => c.value),
		["'Units'"],
	);
});

test("a control cards never show says nothing when it has too many choices", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const names = Array.from({ length: 50001 }, (_, i) => "c" + i);
	const labels = ["Column_Names", "Column_Name"];
	const [hidden, shown] = await decodeCallWidgets(
		{
			columns: { "": { names } },
			arguments: labels.map((label) => [
				label,
				{ widget: { constructor: label, regex: true } },
			]),
		},
		{ arguments: labels.map((label) => ({ label, editor: "other" })) },
	);
	assert.equal(hidden.editor, null);
	assert.equal(hidden.message, undefined);
	assert.match(shown.message, /too many choices/i);
});

test("only lists that become conditions explain too many choices", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const names = Array.from({ length: 50001 }, (_, i) => "c" + i);
	const column = { constructor: "Column_Name" };
	const list = (item_editor) => ({
		constructor: "Vector_Editor",
		item_default: "",
		item_editor,
	});
	const widgets = {
		conditions: list({
			constructor: "Single_Choice",
			values: [
				{ label: "Equals", value: "..Equals", parameters: [["left", column]] },
			],
		}),
		grouped: list({
			constructor: "Single_Choice",
			values: [
				{
					label: "Comparison",
					value: [
						{
							label: "Equals",
							value: "..Equals",
							parameters: [["left", column]],
						},
					],
				},
			],
		}),
		order: { constructor: "Order_By" },
		plain: list(column),
		names: { constructor: "Order_By", name_only: true },
	};
	const labels = Object.keys(widgets);
	const fields = await decodeCallWidgets(
		{
			columns: { "": { names } },
			arguments: labels.map((label) => [label, { widget: widgets[label] }]),
		},
		{ arguments: labels.map((label) => ({ label, editor: "other" })) },
	);
	assert.ok(fields.every((f) => f.editor === null));
	assert.deepEqual(
		fields.filter((f) => f.message).map((f) => f.name),
		["conditions", "grouped", "order"],
	);
	for (const f of fields.slice(0, 3)) {
		assert.match(f.message, /too many choices/i);
		assert.equal(f.retryable, false);
	}
});

/** Column names that count how often a reply is expanded or searched. */
function countedNames(length) {
	const count = { map: 0, filter: 0, every: 0 };
	class Names extends Array {
		map(...args) {
			count.map++;
			return Array.from(this).map(...args);
		}
		filter(...args) {
			count.filter++;
			return super.filter(...args);
		}
		every(...args) {
			count.every++;
			return super.every(...args);
		}
	}
	return { count, names: Names.from({ length }, (_, i) => "c" + i) };
}
test("many pickers over one table share a single reply limit", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const { names, count } = countedNames(30000);
	const labels = Array.from({ length: 1000 }, (_, i) => "column" + i);
	const fields = await decodeCallWidgets(
		{
			columns: { "": { names }, small: { names: ["Units"] } },
			arguments: [
				...labels.map((label) => [
					label,
					{ widget: { constructor: "Column_Name" } },
				]),
				["last", { widget: { constructor: "Column_Name", from: "small" } }],
			],
		},
		{ arguments: labels.map((label) => ({ label, editor: "other" })) },
	);
	assert.equal(fields[0].editor.choices.length, 30000);
	assert.equal(count.map, 1);
	assert.equal(fields[1].editor, null);
	assert.equal(fields[1].retryable, false);
	assert.match(fields[999].message, /too many choices/i);
	// Refused pickers leave room for one that fits.
	assert.equal(fields[1000].editor.choices.length, 1);
});
test("pickers that match no column search their table once", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const { names, count } = countedNames(20000);
	const picker = { constructor: "Column_Name", kinds: ["Textual"] };
	const [field] = await decodeCallWidgets(
		{
			columns: { "": { names, kinds: names.map(() => "Numeric") } },
			arguments: [
				[
					"condition",
					{
						widget: {
							constructor: "Single_Choice",
							values: Array.from({ length: 2000 }, (_, i) => ({
								label: "Option " + i,
								value: "..Option_" + i,
								parameters: [["to", picker]],
							})),
						},
					},
				],
			],
		},
		{ arguments: [{ label: "condition", editor: "other" }] },
	);
	assert.equal(field.editor.choices.length, 2000);
	assert.equal(count.filter, 1);
	assert.equal(count.every, 1);
});
test("checking a wide table's choices lets other requests run", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const { loadTooling } = await import("./graph.mjs");
	await loadTooling();
	let turns = 0;
	let waiting = true;
	const turn = () => {
		turns++;
		if (waiting) setImmediate(turn);
	};
	setImmediate(turn);
	const [field] = await decodeCallWidgets(
		{
			columns: {
				"": { names: Array.from({ length: 3000 }, (_, i) => "Column " + i) },
			},
			arguments: [["column", { widget: { constructor: "Column_Name" } }]],
		},
		{ arguments: [{ label: "column", editor: "expression", feeds: [] }] },
	);
	waiting = false;
	assert.equal(field.editor.choices.length, 3000);
	assert.ok(turns >= 5, "Only " + turns + " turns ran.");
});

test("a control too large only once written out leaves room for the others", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const column = {
		constructor: "Column_Name",
		expression: true,
		reference: true,
	};
	const plain = { widget: { constructor: "Column_Name" } };
	for (const length of [900, 1000, 1100]) {
		const names = Array.from({ length }, (_, i) => "Column " + i);
		const condition = {
			constructor: "Single_Choice",
			values: Array.from({ length: 16 }, (_, i) => ({
				label: "Option " + i,
				value: "..Option_" + i,
				parameters: [
					["left", column],
					["right", column],
				],
			})),
		};
		const labels = ["condition", "b", "c"];
		const fields = await decodeCallWidgets(
			{
				columns: { "": { names } },
				arguments: [
					["condition", { widget: condition }],
					["b", plain],
					["c", plain],
				],
			},
			{ arguments: labels.map((label) => ({ label, editor: "other" })) },
		);
		assert.equal(fields[0].editor, null, length + " columns");
		assert.match(fields[0].message, /too many choices/i);
		for (const f of fields.slice(1))
			assert.equal(f.editor?.choices.length, length, length + " columns");
	}
});
test("a long first column costs nothing where it is not offered", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const names = ["x".repeat(1200), "Units"];
	const picker = { constructor: "Column_Name", kinds: ["Textual"] };
	const [field] = await decodeCallWidgets(
		{
			columns: { "": { names, kinds: ["Numeric", "Numeric"] } },
			arguments: [
				[
					"condition",
					{
						widget: {
							constructor: "Single_Choice",
							values: Array.from({ length: 2000 }, (_, i) => ({
								label: "Option " + i,
								value: "..Option_" + i,
								parameters: [["to", picker]],
							})),
						},
					},
				],
			],
		},
		{ arguments: [{ label: "condition", editor: "other" }] },
	);
	assert.equal(field.editor.choices.length, 2000);
});
test("a table name that is not text never reaches the columns", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const { names, count } = countedNames(10);
	const [field] = await decodeCallWidgets(
		{
			columns: { "": { names } },
			arguments: [
				["column", { widget: { constructor: "Column_Name", from: [""] } }],
			],
		},
		{ arguments: [{ label: "column", editor: "other" }] },
	);
	assert.deepEqual(field.editor, { kind: "text" });
	assert.equal(count.every, 0);
});
test("a cancelled query stops checking choices", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const { loadTooling } = await import("./graph.mjs");
	await loadTooling();
	const abort = new AbortController();
	const names = Array.from({ length: 3000 }, (_, i) => "Column " + i);
	const pending = decodeCallWidgets(
		{
			columns: { "": { names } },
			arguments: [["column", { widget: { constructor: "Column_Name" } }]],
		},
		{ arguments: [{ label: "column", editor: "expression", feeds: [] }] },
		new Set(),
		abort.signal,
	);
	setImmediate(() => abort.abort(Error("Moved on")));
	await assert.rejects(pending, /Moved on/);
});

test("a table is not searched once refused controls have used up the work", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const wide = countedNames(900000);
	const column = { constructor: "Column_Name" };
	// Each builds one list of columns and is refused at the second.
	const refused = Array.from({ length: 12 }, (_, i) => [
		"condition" + i,
		{
			widget: {
				constructor: "Single_Choice",
				values: [
					{
						label: "Equals",
						value: "..Equals",
						parameters: [
							["left", column],
							["right", column],
						],
					},
				],
			},
		},
	]);
	const fields = await decodeCallWidgets(
		{
			columns: {
				"": { names: Array.from({ length: 30000 }, (_, i) => "c" + i) },
				wide: { names: wide.names },
			},
			arguments: [
				...refused,
				["last", { widget: { ...column, from: "wide" } }],
			],
		},
		{ arguments: [] },
	);
	assert.ok(fields.every((f) => f.editor === null));
	assert.match(fields.at(-1).message, /too many choices/i);
	assert.equal(wide.count.filter, 0);
});

test("a long group label over many choices only refuses its own control", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const leaves = Array.from({ length: 20000 }, (_, i) => ({
		label: "Option " + i,
		value: "..Option_" + i,
		parameters: [],
	}));
	const single = (values) => ({
		widget: { constructor: "Single_Choice", values },
	});
	const fields = await decodeCallWidgets(
		{
			arguments: [
				["grouped", single([{ label: "g".repeat(200000), value: leaves }])],
				["next", single(leaves.slice(0, 3))],
			],
		},
		{ arguments: [] },
	);
	assert.equal(fields[0].editor, null);
	assert.match(fields[0].message, /too many choices/i);
	assert.equal(fields[1].editor.choices.length, 3);
});
test("a default that cannot fit is refused before it is written", async (t) => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const name = "x".repeat(2_100_000);
	const raw = {
		columns: { "": { names: [name], kinds: ["Numeric"] } },
		arguments: ["Order_By", "Column_Vector"].map((type) => [
			type,
			{ widget: { constructor: type, kinds: ["Textual"] } },
		]),
	};
	const replace = t.mock.method(String.prototype, "replace");
	const [order, vector] = await decodeCallWidgets(raw, { arguments: [] });
	assert.equal(replace.mock.callCount(), 0);
	assert.equal(order.editor, null);
	// No column matches, so this list has nothing long to offer.
	assert.equal(vector.editor.itemDefault, "''");
});

test("long messages count towards the reply and are not repeated by a refusal", async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const long = (size) => ({ error: { message: "m".repeat(size) } });
	const fields = await decodeCallWidgets(
		{
			columns: { "": { names: ["Units"] } },
			arguments: [
				["first", long(1_500_000)],
				["second", long(1_500_000)],
				["next", { widget: { constructor: "Column_Name" } }],
			],
		},
		{ arguments: [] },
	);
	assert.ok(JSON.stringify(fields).length <= 2_000_000);
	assert.equal(fields[0].message.length, 1_500_000);
	assert.deepEqual(fields[1], { name: "second", editor: null });
	assert.equal(fields[2].editor.choices.length, 1);
});
test("expressions that grow when written back still fit the reply", {
	skip: !process.env.ENSO_IDE_ROOT,
}, async () => {
	const { decodeCallWidgets } = await import("./widgets.mjs");
	const option = { label: "a", value: "..Greater 10", parameters: [] };
	const single = (count) => ({
		widget: {
			constructor: "Single_Choice",
			values: Array.from({ length: count }, () => option),
		},
	});
	// Fits as sent, but each choice gains a pair of parentheses.
	const count = Math.floor(1_990_000 / (JSON.stringify(option).length + 1));
	const labels = ["next", "wide"];
	const fields = await decodeCallWidgets(
		{
			arguments: [
				["next", single(3)],
				["wide", single(count)],
			],
		},
		{
			arguments: labels.map((label) => ({
				label,
				editor: "expression",
				feeds: [],
			})),
		},
	);
	assert.ok(JSON.stringify(fields).length <= 2_000_000);
	assert.deepEqual(
		fields[0].editor.choices.map((c) => c.value),
		Array(3).fill("(..Greater 10)"),
	);
	assert.equal(fields[1].editor, null);
	assert.match(fields[1].message, /too many choices/i);
});
