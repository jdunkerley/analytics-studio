import type { ArgumentControl } from "@analytics-studio/sdk";
import { expect, it } from "vitest";
import * as adapter from "./enso-conditions";

function parameter(name: string, ...values: string[]): ArgumentControl {
	return {
		name,
		editor: {
			kind: "single",
			choices: values.map((value) => ({
				value,
				label: value === "0" ? "<Number Value>" : value,
				parameters: [],
			})),
		},
	};
}
it("uses separate column lists and preserves spaces and quotes in a join key", () => {
	const editor = {
		kind: "list" as const,
		itemDefault: "",
		item: {
			kind: "single" as const,
			choices: [
				{
					value: "..Equals",
					label: "Equals",
					parameters: [
						parameter("left", "'SKU id'", "'Units'"),
						parameter("right", "\"SKU 'key'\""),
					],
				},
			],
		},
	};
	const token = `[(..Equals 'SKU id' "SKU 'key'")]`;
	expect(
		adapter.conditions(editor, "[(..Equals 'SKU id' 'Old key')]")?.obsolete,
	).toBe(true);
	for (const code of [
		"[(..Equals 'SKU id' custom)]",
		"[(..Equals 'SKU id' 'Old key'), other]",
	])
		expect(adapter.conditions(editor, code)?.obsolete).not.toBe(true);
	const form = adapter.conditions(editor, token);
	expect(form?.selected).toEqual({
		choice: "..Equals",
		values: ["'SKU id'", "\"SKU 'key'\""],
	});
	if (!form?.selected) throw Error("Missing selection");
	expect(form.encode(form.selected)).toBe(token);
	expect(
		form?.encode({ choice: "..Equals", values: ["'SKU id'", "'Units'"] }),
	).toBeUndefined();
	expect(adapter.conditions(editor, "[other]")?.selected).toBeUndefined();
});
it("edits numeric comparisons without interpreting arbitrary expressions", () => {
	const editor = {
		kind: "single" as const,
		choices: [
			{
				value: "..Greater",
				label: "..Greater",
				parameters: [parameter("than", "0", "(..Name 'Units')")],
			},
		],
	};
	const form = adapter.conditions(editor, "(..Greater (-10.5))");
	expect(form?.selected).toEqual({ choice: "..Greater", values: ["-10.5"] });
	expect(form?.choices[0]?.label).toBe("Greater");
	for (const n of ["0", "10", "-10.5"]) {
		const token = form?.encode({ choice: "..Greater", values: [n] });
		expect(token).toBe(
			"(..Greater " + (n.startsWith("-") ? "(" + n + ")" : n) + ")",
		);
		expect(adapter.conditions(editor, token ?? "")?.selected?.values).toEqual([
			n,
		]);
	}
	for (const n of ["", "Infinity", "10 x", "0) other (", "01"])
		expect(form?.encode({ choice: "..Greater", values: [n] })).toBeUndefined();
});

it("keeps real column names starting with a less-than sign", () => {
	const editor = {
		kind: "single" as const,
		choices: [
			{
				label: "Equals",
				value: "..Equals",
				parameters: [
					{
						name: "left",
						editor: {
							kind: "single" as const,
							choices: [{ label: "<SKU>", value: "'<SKU>'", parameters: [] }],
						},
					},
				],
			},
		],
	};
	expect(
		adapter.conditions(editor, "(..Equals '<SKU>')")?.selected?.values,
	).toEqual(["'<SKU>'"]);
});

it("recognizes a saved join before filtering out an empty right column list", () => {
	const editor = {
		kind: "list" as const,
		itemDefault: "",
		item: {
			kind: "single" as const,
			choices: [
				{
					label: "Equals",
					value: "..Equals",
					parameters: [parameter("left", "'SKU'"), parameter("right")],
				},
			],
		},
	};
	const form = adapter.conditions(editor, "[(..Equals 'SKU' 'Old key')]");
	expect(form?.obsolete).toBe(true);
	expect(form?.choices).toEqual([]);
	expect(
		form?.encode({ choice: "..Equals", values: ["'SKU'", "'Old key'"] }),
	).toBeUndefined();
	expect(
		adapter.conditions(editor, "[(..Equals 'SKU' custom)]"),
	).toBeUndefined();
});
