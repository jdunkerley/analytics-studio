import type { DiscoveryResult } from "@analytics-studio/sdk";
import { fireEvent, render, screen } from "@testing-library/react";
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
	expect(
		screen.getByRole("button", { name: "Add" }).hasAttribute("disabled"),
	).toBe(true);
});
