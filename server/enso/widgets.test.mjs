import assert from "node:assert/strict";
import test from "node:test";
import { methodPointer, methods } from "./discovery.mjs";
import { decodeWidgets, widgetRequest } from "./widgets.mjs";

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
	assert.equal(save.editor, null);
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
			assert.ok(arg.message);
		}
		assert.equal(read({ action: "Open" }).editor.kind, "file");
		assert.equal(
			read({ existing_only: true }).editor?.kind,
			legacy ? "file" : undefined,
		);
	}
});
