import type { Step } from "@analytics-studio/sdk";
import { tablePreview } from "@analytics-studio/sdk";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { Graph, streamLayout, wireTurn } from "./graph";

function node(id: string, ...inputs: string[]): Step {
	return {
		id,
		name: id,
		expression: id,
		result: tablePreview([], []),
		bindings: inputs.map((stepId, index) => ({
			argument: String(index),
			kind: "table",
			stepId,
		})),
	};
}

it("lays out a consumer listed before its source without reordering the snapshot", () => {
	const steps = Object.freeze([node("sum", "orders"), node("orders")]);
	const cells = streamLayout(steps);
	expect(cells.get("orders")).toEqual({ gridRow: 1, gridColumn: 1 });
	expect(cells.get("sum")).toEqual({ gridRow: 2, gridColumn: 1 });
	expect(steps.map((step) => step.id)).toEqual(["sum", "orders"]);
});

it("schedules reversed chains and shared secondary inputs by dependency", () => {
	const cells = streamLayout([
		node("convert", "join", "rates"),
		node("join", "sort", "rates"),
		node("sort", "orders"),
		node("rates"),
		node("orders"),
	]);
	expect(cells.get("orders")?.gridRow).toBe(1);
	expect(cells.get("sort")?.gridRow).toBe(2);
	expect(cells.get("rates")?.gridRow).toBe(2);
	expect(cells.get("join")?.gridRow).toBe(3);
	expect(cells.get("convert")?.gridRow).toBe(4);
});

it("keeps cyclic cards visible without disrupting independent chains", () => {
	const cells = streamLayout([
		node("x", "y"),
		node("y", "x"),
		node("sum", "orders"),
		node("orders"),
	]);
	expect(cells.get("x")?.gridRow).toBe(1);
	expect(cells.get("y")?.gridRow).toBe(1);
	expect(cells.get("x")?.gridColumn).not.toBe(cells.get("y")?.gridColumn);
	expect(cells.get("sum")?.gridRow).toBe(2);
});

it("places a secondary chain just above its join and reuses its column", () => {
	const positions = streamLayout([
		node("customers"),
		node("clean", "customers"),
		node("rates"),
		node("orders"),
		node("filter", "orders"),
		node("sort", "filter"),
		node("join", "sort", "clean"),
		node("convert", "join", "rates"),
	]);
	expect(positions.get("orders")).toEqual({ gridRow: 1, gridColumn: 1 });
	for (const id of ["filter", "sort", "join"])
		expect(positions.get(id)?.gridColumn).toBe(1);
	expect(positions.get("customers")).toEqual({ gridRow: 2, gridColumn: 2 });
	expect(positions.get("clean")).toEqual({ gridRow: 3, gridColumn: 2 });
	expect(positions.get("rates")).toEqual({ gridRow: 4, gridColumn: 2 });
	expect(positions.get("convert")).toEqual({ gridRow: 5, gridColumn: 1 });
});

it("uses two grid columns for independent read-only sources without Add Source", () => {
	const { container } = render(
		<Graph steps={[node("orders"), node("rates")]}>{null}</Graph>,
	);
	const grid = container.querySelector<HTMLElement>(".stream-graph");
	expect(grid?.style.gridTemplateColumns.replace(/\s/g, "")).toBe(
		"repeat(2,minmax(360px,1fr))",
	);
	expect(container.querySelector(".source-slot")).toBeNull();
});

it("places Add Source above a delayed secondary without adding a column", () => {
	const steps = [
		node("main"),
		node("rates"),
		node("sort", "main"),
		node("join", "sort", "rates"),
	];
	const { container } = render(
		<Graph steps={steps} addSource="Source">
			{null}
		</Graph>,
	);
	const slot = container.querySelector<HTMLElement>(".source-slot");
	expect(slot?.style.gridRow).toBe("1");
	expect(slot?.style.gridColumn).toBe("2");
	expect(
		slot?.parentElement?.style.gridTemplateColumns.replace(/\s/g, ""),
	).toBe("repeat(2,minmax(360px,1fr))");
});

it("gives an independent stream its landing cell before a competing fork", () => {
	const cells = streamLayout([
		node("orders"),
		node("rates"),
		node("customers"),
		node("filtered", "orders"),
		node("joined", "orders", "rates"),
		node("cleaned", "customers"),
	]);
	expect(cells.get("customers")?.gridColumn).toBe(2);
	expect(cells.get("cleaned")).toEqual({ gridRow: 2, gridColumn: 2 });
	expect(cells.get("joined")).toEqual({ gridRow: 2, gridColumn: 3 });
});

it("keeps a secondary chain together when a delayed fork needs its column", () => {
	const cells = streamLayout([
		node("orders"),
		node("branch", "orders"),
		node("customers"),
		node("clean", "customers"),
		node("filter", "orders"),
		node("sort", "filter"),
		node("join", "sort", "clean", "branch"),
	]);
	expect(cells.get("customers")).toEqual({ gridRow: 2, gridColumn: 2 });
	expect(cells.get("clean")).toEqual({ gridRow: 3, gridColumn: 2 });
	expect(cells.get("branch")).toEqual({ gridRow: 3, gridColumn: 3 });
});

it("keeps a gap clear and gives the main stream priority over a delayed fork", () => {
	const cells = streamLayout([
		node("stations"),
		node("later", "stations"),
		node("early", "stations"),
		node("first", "stations", "early"),
		node("second", "first", "later"),
	]);
	expect(cells.get("early")).toEqual({ gridRow: 2, gridColumn: 2 });
	expect(cells.get("later")).toEqual({ gridRow: 3, gridColumn: 2 });
	expect(cells.get("first")).toEqual({ gridRow: 3, gridColumn: 1 });
	expect(cells.get("second")).toEqual({ gridRow: 4, gridColumn: 1 });
});

it.each(["rates", "clean"])(
	"keeps the main stream in place when previewing %s",
	(producer) => {
		const steps = [
			node("rates"),
			node("clean", "rates"),
			node("orders"),
			node("filter", "orders"),
			node("sort", "filter"),
			node("join", "sort", "clean"),
			node("total", "join"),
		];
		const before = streamLayout(steps);
		const after = streamLayout([...steps, node("preview", producer)]);
		expect(before.get("rates")?.gridRow).toBe(2);
		expect(after.get("rates")).toEqual({ gridRow: 1, gridColumn: 2 });
		for (const id of ["orders", "filter", "sort", "join", "total"])
			expect(after.get(id)).toEqual(before.get(id));
	},
);

it.each([false, true])(
	"fills the Add Source slot without moving a secondary with preview=%s",
	(preview) => {
		const steps = [
			node("orders"),
			node("rates"),
			node("join", "orders", "rates"),
		];
		if (preview) steps.push(node("preview", "rates"));
		const before = streamLayout(steps);
		const after = streamLayout([...steps, node("extra")]);
		expect(after.get("extra")).toEqual({ gridRow: 1, gridColumn: 3 });
		for (const [id, cell] of before) expect(after.get(id)).toEqual(cell);
	},
);

it("keeps a shared fork's original output ahead of an appended preview", () => {
	const steps = [
		node("orders"),
		node("side", "orders"),
		node("filter", "orders"),
		node("sort", "filter"),
		node("join", "sort", "side"),
	];
	const before = streamLayout(steps);
	const after = streamLayout([...steps, node("preview", "side")]);
	for (const id of ["orders", "filter", "sort", "join"])
		expect(after.get(id)).toEqual(before.get(id));
});

it("keeps the main column when its source also supplies an audit stream", () => {
	const steps = [
		node("rates"),
		node("orders"),
		node("filter", "orders"),
		node("sort", "filter"),
		node("join", "sort", "rates"),
		node("auditSource"),
		node("audit", "auditSource", "orders"),
	];
	const before = streamLayout(steps);
	const after = streamLayout([...steps, node("preview", "rates")]);
	for (const id of ["orders", "filter", "sort", "join", "auditSource", "audit"])
		expect(after.get(id)).toEqual(before.get(id));
});

it("keeps both upstream streams in place when previewing a secondary join", () => {
	const steps = [
		node("archive"),
		node("orders"),
		node("check", "orders", "archive"),
		node("filter", "orders"),
		node("sort", "filter"),
		node("report", "sort", "check"),
		node("audit", "archive"),
	];
	const before = streamLayout(steps);
	const after = streamLayout([...steps, node("preview", "check")]);
	expect(before.get("check")?.gridRow).toBe(3);
	expect(after.get("check")?.gridRow).toBe(2);
	for (const { id } of steps)
		if (id !== "check") expect(after.get(id), id).toEqual(before.get(id));
});

it("keeps a secondary fork under its parent when an earlier main child loses the column", () => {
	const steps = [
		node("orders"),
		node("filter", "orders"),
		node("rates"),
		node("sort", "filter"),
		node("normalize", "rates", "orders"),
		node("sample", "filter"),
		node("report", "sample", "normalize"),
		node("audit", "rates", "sample"),
	];
	const before = streamLayout(steps);
	const after = streamLayout([...steps, node("clean", "rates")]);
	expect(after.get("normalize")).toEqual({ gridRow: 3, gridColumn: 2 });
	expect(after.get("clean")).toEqual({ gridRow: 2, gridColumn: 3 });
	for (const [id, cell] of before) expect(after.get(id), id).toEqual(cell);
});

it("reuses the main continuation's column for a later secondary fork", () => {
	const cells = streamLayout([
		node("reports"),
		node("orders"),
		node("sample", "orders"),
		node("filter", "reports"),
		node("sort", "filter"),
		node("report", "sort", "sample"),
		node("clean", "orders"),
	]);
	expect(cells.get("clean")).toEqual({ gridRow: 2, gridColumn: 2 });
	expect(cells.get("sample")).toEqual({ gridRow: 3, gridColumn: 2 });
	expect(
		Math.max(...Array.from(cells.values(), (cell) => cell.gridColumn)),
	).toBe(2);
});

it("keeps a secondary chain together when a preview branches from its middle", () => {
	const steps = [
		node("rates"),
		node("clean", "rates"),
		node("orders"),
		node("join", "orders", "clean"),
	];
	const before = streamLayout(steps);
	const after = streamLayout([...steps, node("preview", "rates")]);
	expect(after.get("clean")).toEqual(before.get("clean"));
	expect(after.get("preview")).toEqual({ gridRow: 2, gridColumn: 3 });
	expect(after.get("join")).toEqual(before.get("join"));
});

it("keeps previews of secondary chains beside the original output", () => {
	expectStableExtension(
		[
			node("rates"),
			node("clean", "rates"),
			node("orders"),
			node("join", "orders", "clean"),
		],
		"clean",
	);
	expectStableExtension(
		[
			node("orders"),
			node("rates"),
			node("join", "orders", "rates"),
			node("extra"),
		],
		"rates",
	);
	const fork = [
		node("orders"),
		node("stations"),
		node("totals", "orders"),
		node("joined", "orders", "totals"),
	];
	expect(streamLayout(fork).get("orders")?.gridColumn).toBe(1);
	expectStableExtension(fork, "totals");
	expectStableExtension(
		[
			node("orders"),
			node("side", "orders"),
			node("tidy", "side"),
			node("filter", "orders"),
			node("sort", "filter"),
			node("join", "sort", "tidy"),
		],
		"tidy",
	);
	expectStableExtension(
		[
			node("orders"),
			node("clean", "orders"),
			node("agg", "clean"),
			node("joined", "orders", "agg"),
		],
		"agg",
	);
});

function expectStableExtension(steps: Step[], parent: string) {
	const before = streamLayout(steps);
	const after = streamLayout([...steps, node("extension", parent)]);
	for (const [id, cell] of before) expect(after.get(id), id).toEqual(cell);
}

it("keeps independent sources and parallel streams in place on extension", () => {
	const sources = [node("orders"), node("rates")];
	expectStableExtension(sources, "rates");
	expectStableExtension(
		[node("a"), node("fa", "a"), node("b"), node("fb", "b")],
		"fa",
	);
	const cells = streamLayout([
		...sources,
		node("preview", "rates"),
		node("filter", "orders"),
		node("join", "filter", "rates"),
	]);
	expect(cells.get("orders")?.gridColumn).toBe(1);
	expect(cells.get("rates")?.gridColumn).toBe(2);
});

it("keeps the first fork in its column when extended, including the Bike sum", () => {
	expectStableExtension(
		[node("stations"), node("busy", "stations"), node("total", "stations")],
		"busy",
	);
	expectStableExtension(
		[
			node("orders"),
			node("side", "orders"),
			node("filter", "orders"),
			node("sort", "filter"),
			node("join", "sort", "side"),
			node("preview", "side"),
		],
		"join",
	);
	expectStableExtension(
		[
			node("rates"),
			node("orders"),
			node("filter", "orders"),
			node("sort", "filter"),
			node("join", "sort", "rates"),
			node("auditSource"),
			node("audit", "auditSource", "orders"),
			node("preview", "rates"),
		],
		"join",
	);
});

it("keeps an unrelated continuation under its source beside a literal-primary join", () => {
	const cells = streamLayout([
		node("lookup"),
		node("orders"),
		{
			...node("join"),
			bindings: [
				{ argument: "left", kind: "table", literal: "[]" },
				{ argument: "right", kind: "table", stepId: "lookup" },
			],
		},
		node("sort", "orders"),
	]);
	expect(cells.get("orders")).toEqual({ gridRow: 1, gridColumn: 1 });
	expect(cells.get("sort")).toEqual({ gridRow: 2, gridColumn: 1 });
	expect(cells.get("join")).toEqual({ gridRow: 2, gridColumn: 2 });
});

it("keeps a literal-primary join ahead of a secondary preview", () => {
	const steps: Step[] = [
		node("rates"),
		{
			...node("join"),
			bindings: [
				{ argument: "left", kind: "table", literal: "[]" },
				{ argument: "right", kind: "table", stepId: "rates" },
			],
		},
		node("total", "join"),
	];
	expectStableExtension(steps, "rates");
	const cells = streamLayout([...steps, node("preview", "rates")]);
	expect(cells.get("join")).toEqual({ gridRow: 2, gridColumn: 1 });
	expect(cells.get("preview")).toEqual({ gridRow: 2, gridColumn: 2 });
});

it("anchors the primary ahead of a longer secondary declared first", () => {
	const cells = streamLayout([
		node("other"),
		node("clean", "other"),
		node("main"),
		node("join", "main", "clean"),
	]);
	expect(cells.get("main")?.gridColumn).toBe(1);
	expect(cells.get("join")?.gridColumn).toBe(1);
	expect(cells.get("other")?.gridColumn).toBe(2);
});

it("does not promote a secondary input when the first uses a literal", () => {
	const cells = streamLayout([
		node("unused"),
		node("right"),
		{
			...node("join"),
			bindings: [
				{ argument: "left", kind: "table", literal: "[]" },
				{ argument: "right", kind: "table", stepId: "right" },
			],
		},
	]);
	expect(cells.get("right")?.gridColumn).toBe(2);
	expect(cells.get("join")?.gridColumn).toBe(1);
});

it("keeps a shared parameter above its earliest consumer and leaves unused sources at the top", () => {
	const parameter = {
		argument: "limit",
		kind: "scalar",
		stepId: "limit",
	} as const;
	const positions = streamLayout([
		node("orders"),
		node("limit"),
		node("unused"),
		node("sort", "orders"),
		{
			...node("first"),
			bindings: [
				{ argument: "table", kind: "table", stepId: "sort" },
				parameter,
			],
		},
		{
			...node("second"),
			bindings: [
				{ argument: "table", kind: "table", stepId: "first" },
				parameter,
			],
		},
	]);
	expect(positions.get("limit")).toEqual({ gridRow: 2, gridColumn: 2 });
	expect(positions.get("unused")?.gridRow).toBe(1);
	expect(positions.get("first")?.gridRow).toBe(3);
});

it.each([4, 5, 12])(
	"fits %i outgoing bends in the gap below a card",
	(count) => {
		const start = 240;
		const top = start + 84;
		let previous = top;
		for (let slot = 0; slot < count; slot++) {
			const turn = wireTurn(start, top, slot, count);
			expect(turn).toBeLessThan(previous);
			expect(turn - 10).toBeGreaterThanOrEqual(start + 14);
			previous = turn;
		}
	},
);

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
	const fork = streamLayout([table("a"), table("b", "a"), table("c", "a")]);
	expect(fork.get("c")).toEqual({ gridColumn: 2, gridRow: 2 });
	const layout = streamLayout([
		table("a"),
		table("b"),
		table("c", "b"),
		table("d", "a"),
		table("e", "c"),
	]);
	expect(["a", "b", "c", "d", "e"].map((id) => layout.get(id))).toEqual([
		{ gridColumn: 1, gridRow: 1 },
		{ gridColumn: 2, gridRow: 1 },
		{ gridColumn: 2, gridRow: 2 },
		{ gridColumn: 1, gridRow: 2 },
		{ gridColumn: 2, gridRow: 3 },
	]);
});
