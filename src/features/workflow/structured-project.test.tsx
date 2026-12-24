import type { SessionCore, StructuredGraph } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { StructuredProject } from "./structured-project";

const commit = vi.hoisted(() => vi.fn<SessionCore["commit"]>());
// Edits made on the graph itself would not reach this.
vi.mock("@analytics-studio/sdk", async (original) => {
	const sdk = await original<typeof import("@analytics-studio/sdk")>();
	return {
		...sdk,
		structuredSession(graph: StructuredGraph) {
			const core = sdk.structuredSession(graph);
			commit.mockImplementation((edit) => core.commit(edit));
			return { ...core, commit };
		},
	};
});

/** Open a saved graph of a table and a filter, and the menu of one of its cards. */
async function openMenu(card: string) {
	localStorage.setItem(
		"studio.structured",
		JSON.stringify({
			format: "structured-1",
			graphId: "saved",
			revision: 0,
			next: 3,
			items: [
				{ id: "n1", name: "table", operation: "table", values: [] },
				{ id: "n2", name: "filter", operation: "filter", values: ["n1", null] },
			],
		}),
	);
	const { showModal, close } = HTMLDialogElement.prototype;
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
		fireEvent(this, new Event("close"));
	};
	onTestFinished(() => {
		Object.assign(HTMLDialogElement.prototype, { showModal, close });
		localStorage.clear();
		commit.mockClear();
	});
	render(<StructuredProject active />);
	await press("Actions for " + card);
}
const press = (name: string) =>
	act(async () => fireEvent.click(screen.getByRole("button", { name })));

it.each(["Delete", "Bypass"])("sends %s to the session", async (name) => {
	await openMenu("filter");
	await press(name);
	expect(commit).toHaveBeenCalledOnce();
	expect(screen.queryByRole("article", { name: "filter" })).toBeNull();
});
it("stays usable when an edit fails without an answer", async () => {
	await openMenu("filter");
	commit.mockRejectedValueOnce(Error("Out of memory."));
	await press("Delete");
	expect(screen.getByRole("alert").textContent).toContain("Out of memory.");
	// An error without a reason still says that something went wrong.
	commit.mockRejectedValueOnce(Error(""));
	await press("Delete");
	expect(screen.getByRole("alert").textContent).toBe("Edit failed.");
	expect(
		screen.getByRole("region", { name: "Workflow" }).hasAttribute("inert"),
	).toBe(false);
	await press("Delete");
	expect(screen.queryByRole("article", { name: "filter" })).toBeNull();
});
