import type { DiscoveryResult } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { AddStep } from "./add-step";

it("resolves remote operations in the shared picker and explains unsupported arguments", async () => {
	let answer: (d: DiscoveryResult) => void = () => {
		throw Error("Missing request");
	};
	const discover = vi.fn(
		() =>
			new Promise<DiscoveryResult>((resolve) => {
				answer = resolve;
			}),
	);
	const session = {
		discovery: { discover },
		graph: {
			graphId: "project",
			revision: 4,
			capabilities: { source: true, execution: true, history: false },
			nodes: [
				{
					id: "a",
					name: "table",
					inputs: [],
					outputs: [{ id: "out", type: "Table" }],
				},
			],
		},
	};
	render(
		<AddStep
			trigger={createRef()}
			producer="a"
			session={session}
			disabled={false}
			focusAdded={() => {}}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (dialog)
		dialog.showModal = () => {
			dialog.open = true;
		};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	expect(screen.getByText("Loading components…")).toBeDefined();
	expect(discover).toHaveBeenCalledWith({
		graphId: "project",
		revision: 4,
		context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
	});
	answer({
		kind: "components",
		components: [
			{
				name: "choose",
				key: "A.choose",
				qualifiedName: "A.choose",
				category: "A",
				label: "choose",
				unavailable: "Column editor unavailable.",
				result: "Table",
				aliases: [],
				arguments: [{ label: "field", choices: [], type: "Column" }],
				defaults: [""],
			},
		],
	});
	const option = await screen.findByRole("button", {
		name: "choose · from table",
	});
	expect(option.textContent).toContain("A.choose");
	fireEvent.click(option);
	expect(screen.getByText("Column editor unavailable.")).toBeDefined();
	expect(screen.getByLabelText("Step name").hasAttribute("readOnly")).toBe(
		true,
	);
	expect(
		screen.getByRole("button", { name: "Add" }).hasAttribute("disabled"),
	).toBe(true);
});
it("drops a late response on project change and shows typed overloads before selection", async () => {
	let finish: (result: DiscoveryResult) => void = () => {
		throw Error("Not started");
	};
	const pending = new Promise<DiscoveryResult>((resolve) => {
		finish = resolve;
	});
	const graph = {
		graphId: "old",
		revision: 0,
		capabilities: { source: true, execution: true, history: false },
		nodes: [
			{
				id: "a",
				name: "table",
				inputs: [],
				outputs: [{ id: "out", type: "Table" }],
			},
		],
	};
	const props = {
		trigger: createRef<HTMLButtonElement>(),
		producer: "a",
		disabled: false,
		focusAdded: () => {},
	};
	const picker = (
		graphId: string,
		discover: () => Promise<DiscoveryResult>,
	) => (
		<AddStep
			{...props}
			session={{ graph: { ...graph, graphId }, discovery: { discover } }}
		/>
	);
	const { rerender } = render(picker("old", () => pending));
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing picker");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	const entry = (type: string) => ({
		name: "choose",
		key: type,
		receiverType: "A." + type,
		qualifiedName: "A.choose",
		category: "A",
		label: "choose",
		result: "Table",
		aliases: [],
		arguments: [
			{
				label: "value",
				type,
				optional: true,
				choices: [],
				defaultExpression: "Zero",
			},
		],
		defaults: [""],
	});
	rerender(
		picker("new", async () => ({
			kind: "components",
			components: [entry("Text"), entry("Integer")],
		})),
	);
	const rows = await screen.findAllByRole("button", {
		name: "choose · from table",
	});
	await act(async () => finish({ kind: "components", components: [] }));
	expect(
		screen.getAllByRole("button", { name: "choose · from table" }),
	).toHaveLength(2);
	expect(rows[0]?.textContent).toContain("value: Text = Zero");
	const stars = screen.getAllByRole("button", {
		name: "Favourite choose · from table",
	});
	expect(stars[0]?.getAttribute("aria-describedby")).toBe(
		rows[0]?.getAttribute("aria-describedby"),
	);
	expect(rows[1]?.textContent).toContain("A.Integer");
	expect(rows[1]?.textContent).toContain("value: Integer = Zero");
});
