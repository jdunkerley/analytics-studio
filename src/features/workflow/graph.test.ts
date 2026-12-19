import type { Step } from "@analytics-studio/sdk";
import { tablePreview } from "@analytics-studio/sdk";
import { expect, it } from "vitest";
import { streamLayout } from "./graph";

it("places independent producers in distinct columns and keeps each receiver underneath", () => {
	function table(id: string, parent?: string): Step {
		return {
			id,
			name: id,
			expression: id,
			result: tablePreview([], []),
			bindings: parent
				? [{ argument: "table", kind: "table", stepId: parent }]
				: [],
		};
	}
	const layout = streamLayout([
		table("a"),
		table("b"),
		table("c", "b"),
		table("d", "a"),
		table("e", "c"),
	]);
	expect([...layout.values()]).toEqual([
		{ gridColumn: 1, gridRow: 1 },
		{ gridColumn: 2, gridRow: 1 },
		{ gridColumn: 2, gridRow: 2 },
		{ gridColumn: 1, gridRow: 2 },
		{ gridColumn: 2, gridRow: 3 },
	]);
});
