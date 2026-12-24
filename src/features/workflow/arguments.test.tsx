import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { ArgumentWidget } from "./arguments";

it.each([
	"boolean",
	"integer",
	"float",
	"date",
	"time",
	"datetime",
	"string",
	"password",
] as const)("renders %s inline", (widget) => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{ widget, label: "value", choices: [] }}
			value=""
			disabled={false}
			commit={commit}
			cancel={() => {}}
		/>,
	);
	const input = screen.getByLabelText("value") as HTMLInputElement;
	expect(input.type).toBe(
		(
			{
				boolean: "checkbox",
				integer: "number",
				float: "number",
				datetime: "datetime-local",
				string: "text",
			} as Record<string, string>
		)[widget] ?? widget,
	);
	if (widget === "password") {
		expect(input.disabled).toBe(true);
		expect(commit).not.toHaveBeenCalled();
	}
	if (widget === "boolean") {
		fireEvent.click(input);
		expect(commit).toHaveBeenCalledWith("boolean:true");
	}
});

it("never displays even multiline secret defaults", () => {
	const { container } = render(
		<ArgumentWidget
			argument={{ widget: "password", label: "secret", choices: [] }}
			value={"sensitive\nvalue"}
			disabled={false}
			commit={vi.fn()}
			cancel={vi.fn()}
		/>,
	);
	expect(container.textContent).not.toContain("sensitive");
});

it("keeps text with a zone or sub-millisecond precision editable as an expression", () => {
	render(
		<ArgumentWidget
			argument={{ label: "when", widget: "datetime", choices: [] }}
			disabled={false}
			value="2026-01-01T01:02:03.123456Z"
			commit={vi.fn()}
			cancel={vi.fn()}
		/>,
	);
	expect(screen.getByDisplayValue("2026-01-01T01:02:03.123456Z")).toBeTruthy();
});

it("retains an integer error without submitting an invalid value", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{ label: "n", widget: "integer", choices: [] }}
			disabled={false}
			value=""
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	const n = screen.getByLabelText("n");
	fireEvent.change(n, { target: { value: "1.5" } });
	fireEvent.blur(n);
	expect(screen.getByRole("alert")).toBeTruthy();
	expect(commit).not.toHaveBeenCalled();
	fireEvent.change(n, { target: { value: "0" } });
	fireEvent.blur(n);
	expect(commit).toHaveBeenCalledWith("0");
});
it("submits the expression even if a tag matches while typing", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{ label: "side", literal: true, choices: ["..Right"] }}
			disabled={false}
			value=""
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	const n = screen.getByRole("textbox");
	fireEvent.change(n, { target: { value: "..Right" } });
	fireEvent.blur(n);
	expect(commit).toHaveBeenCalledWith("..Right");
});

it("sets false directly from an omitted tagged Boolean suggestion", async () => {
	// Exercise the adapter-to-widget boundary with real suggestion translation.
	const { discoverMethods } = await vi.importActual<{
		discoverMethods: (
			session: unknown,
			graph: unknown,
			request: unknown,
		) => import("@analytics-studio/sdk").DiscoveryResult;
	}>("../../../server/enso/discovery.mjs");
	const type = "Standard.Table.Table.Table";
	const suggestion = {
		module: "Standard.Table.Table",
		type: "method",
		selfType: type,
		name: "example",
		returnType: type,
		arguments: [
			{
				name: "flag",
				reprType: "Standard.Base.Data.Boolean.Boolean",
				tagValues: ["True", "False"],
			},
		],
	};
	const identity = { graphId: "g", revision: 1 };
	const result = discoverMethods(
		{ snapshot: { entries: [{ suggestion }] } },
		{
			...identity,
			capabilities: { editSource: true },
			nodes: [{ id: "a", name: "trips", outputs: [{ id: "result", type }] }],
		},
		{
			...identity,
			context: { kind: "append", producer: { nodeId: "a", portId: "result" } },
		},
	);
	const argument =
		result.kind === "components" && result.components[0]?.arguments[0];
	if (!argument) throw Error("Expected discovered Boolean");

	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={argument}
			value=""
			disabled={false}
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Set flag to false" }));
	expect(commit.mock.calls).toEqual([["boolean:false"]]);
	const configured = discoverMethods(
		{ snapshot: { entries: [{ suggestion }] } },
		{
			...identity,
			capabilities: { editSource: true },
			nodes: [
				{ id: "a", name: "trips", outputs: [{ id: "result", type }] },
				{
					id: "b",
					name: "example",
					call: { callee: "trips.example", args: [{ code: "(1 > 3)" }] },
					outputs: [],
				},
			],
		},
		{
			...identity,
			context: {
				kind: "append",
				producer: { nodeId: "a", portId: "result" },
				configureNodeId: "b",
			},
		},
	);
	const existing = configured.kind === "components" && configured.components[0];
	if (!existing) throw Error("Expected existing call");
	expect(existing.arguments[0]?.widget).toBe("expression");
	expect(existing.defaults[0]).toBe("(1 > 3)");
});
it("does not resubmit a rejected value on Enter", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{ label: "n", widget: "integer", choices: [] }}
			value="3"
			disabled={false}
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	const field = screen.getByLabelText("n");
	field.focus();
	fireEvent.keyDown(field, { key: "Enter" });
	expect(commit).not.toHaveBeenCalled();
});

it.each(["enabled", "false"])(
	"replaces feed %s with literal False without executing True",
	(feed) => {
		const commit = vi.fn();
		render(
			<ArgumentWidget
				argument={{
					widget: "boolean",
					label: "flag",
					choices: ["enabled", "false", "true"],
					feeds: ["enabled", "false", "true"],
					literal: true,
					editor: "expression",
				}}
				value={feed}
				disabled={false}
				commit={commit}
				cancel={vi.fn()}
			/>,
		);
		fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
		expect(
			(screen.getByRole("checkbox") as HTMLInputElement).indeterminate,
		).toBe(true);
		fireEvent.click(screen.getByRole("button", { name: "Set flag to false" }));
		expect(commit.mock.calls).toEqual([["boolean:false"]]);
	},
);

it("commits explicit empty text even when another field was rejected", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{ label: "prefix", widget: "string", choices: [] }}
			rejected
			value=""
			disabled={false}
			commit={commit}
			cancel={() => {}}
		/>,
	);
	const input = screen.getByLabelText("prefix");
	input.focus();
	fireEvent.keyDown(input, { key: "Enter" });
	expect(commit).toHaveBeenCalledWith('""');
});

it("distinguishes a text literal from a feed with the same spelling", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{
				widget: "string",
				label: "prefix",
				editor: "text",
				literal: true,
				choices: ["prefix"],
				feeds: ["prefix"],
			}}
			value={JSON.stringify("prefix")}
			disabled={false}
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	const select = screen.getByRole("combobox") as HTMLSelectElement;
	expect(select.value).toBe("");
	fireEvent.change(select, { target: { value: "prefix" } });
	expect(commit).toHaveBeenCalledWith("prefix");
});

it("shows the connected output again after its name is retyped", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{
				widget: "expression",
				label: "value",
				literal: true,
				choices: ["count"],
				feeds: ["count"],
			}}
			value="count"
			disabled={false}
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	const select = screen.getByRole("combobox") as HTMLSelectElement;
	fireEvent.change(select, { target: { value: "" } });
	const field = screen.getByRole("textbox");
	fireEvent.change(field, { target: { value: "count" } });
	fireEvent.blur(field);
	expect(select.value).toBe("count");
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(commit).not.toHaveBeenCalled();
});

it("still commits erased text over a connected output as empty text", () => {
	const commit = vi.fn();
	render(
		<ArgumentWidget
			argument={{
				widget: "string",
				label: "prefix",
				literal: true,
				choices: ["feed"],
				feeds: ["feed"],
			}}
			value="feed"
			disabled={false}
			commit={commit}
			cancel={vi.fn()}
		/>,
	);
	fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
	const field = screen.getByRole("textbox");
	fireEvent.change(field, { target: { value: "a" } });
	fireEvent.change(field, { target: { value: "" } });
	fireEvent.blur(field);
	expect(commit.mock.calls).toEqual([['""']]);
});

it.each([true, false])(
	"returns focus to the selector when Enter restores a feed on existing=%s",
	(existing) => {
		render(
			<ArgumentWidget
				argument={{
					widget: "integer",
					label: "count",
					literal: true,
					choices: ["feed"],
					feeds: ["feed"],
				}}
				existing={existing}
				value="feed"
				disabled={false}
				commit={vi.fn()}
				cancel={vi.fn()}
			/>,
		);
		const select = screen.getByRole("combobox") as HTMLSelectElement;
		fireEvent.change(select, { target: { value: "" } });
		const number = screen.getByRole("spinbutton");
		number.focus();
		fireEvent.keyDown(number, { key: "Enter" });
		expect(screen.queryByRole("spinbutton")).toBeNull();
		expect(select.value).toBe("feed");
		expect(document.activeElement).toBe(select);
	},
);

it.each([
	{ name: "Join", prefix: "", props: { editor: "feed" as const } },
	{
		name: "Filter",
		prefix: "From ",
		props: { widget: "float" as const, literal: true },
	},
])(
	"keeps showing a rejected $name output in the selector",
	({ prefix, props }) => {
		const [a, b] = [`${prefix}A`, `${prefix}B`];
		const port = (id: string) => ({ id, type: "table" });
		const node = (id: string) => ({
			id,
			name: id,
			inputs: [],
			outputs: [port("result")],
		});
		const graph = {
			graphId: "g",
			revision: 1,
			capabilities: { source: false, history: true, execution: false },
			nodes: [
				node("A"),
				node("B"),
				{
					...node("join"),
					inputs: [
						{
							id: "right",
							type: "table",
							role: "secondary" as const,
							required: true,
							binding: {
								kind: "connection" as const,
								source: { nodeId: "A", portId: "result" },
							},
						},
					],
				},
			],
		};
		const view = (value: string, rejected = false) => (
			<ArgumentWidget
				argument={{
					label: "right",
					portId: "right",
					type: "table",
					...props,
					outputChoicePrefix: prefix,
					choices: [a],
				}}
				consumer="join"
				choiceGraph={graph}
				existing
				rejected={rejected}
				value={value}
				disabled={false}
				commit={vi.fn()}
				cancel={vi.fn()}
			/>
		);
		const { rerender } = render(view(a));
		const select = screen.getByRole("combobox") as HTMLSelectElement;
		act(() => select.focus());
		expect([...select.options].map((o) => o.value)).toContain(b);
		fireEvent.change(select, { target: { value: b } });
		rerender(view(b, true));
		expect(select.value).toBe(b);
		expect(screen.queryByRole("spinbutton")).toBeNull();
		act(() => select.blur());
		expect(select.value).toBe(b);
		expect(screen.queryByRole("spinbutton")).toBeNull();
		rerender(view(a));
		expect(select.value).toBe(a);
		expect([...select.options].map((o) => o.value)).not.toContain(b);
	},
);
it("keeps an untouched value open over a connected output through a window switch", () => {
	render(
		<ArgumentWidget
			argument={{
				label: "count",
				choices: ["feed"],
				literal: true,
				widget: "integer",
			}}
			value="feed"
			disabled={false}
			commit={vi.fn()}
			cancel={vi.fn()}
		/>,
	);
	fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
	const number = screen.getByRole("spinbutton");
	number.focus();
	const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
	onTestFinished(() => focused.mockRestore());
	fireEvent.blur(number);
	expect(number.isConnected).toBe(true);
	focused.mockReturnValue(true);
	fireEvent.blur(number);
	expect(screen.queryByRole("spinbutton")).toBeNull();
});
