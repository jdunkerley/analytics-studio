import type { SessionCore, StructuredGraph } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { ActiveProvider, LeaveGuard } from "@/features/shell/shell";
import { entries, renderStudio } from "@/test/studio";
import { Workspace } from "./workspace";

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

/** Save a graph of a table and a filter, and let its dialogs open. */
function save() {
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
}
/** Open that graph, and the menu of one of its cards. */
async function openMenu(card: string) {
	save();
	const guard: { current: (() => boolean) | null } = { current: null };
	render(
		<LeaveGuard.Provider value={guard}>
			<ActiveProvider.Provider value={entries().structured}>
				<Workspace />
			</ActiveProvider.Provider>
		</LeaveGuard.Provider>,
	);
	await act(async () => {});
	await press("Actions for " + card);
	return guard;
}
const press = (name: string) =>
	act(async () => fireEvent.click(screen.getByRole("button", { name })));

it.each(["Delete", "Bypass"])("sends %s to the session", async (name) => {
	await openMenu("filter");
	await press(name);
	expect(commit).toHaveBeenCalledOnce();
	expect(screen.queryByRole("article", { name: "filter" })).toBeNull();
});
it("cannot be left while an edit from a menu runs", async () => {
	const guard = await openMenu("filter");
	let refuse = () => {};
	commit.mockReturnValueOnce(
		new Promise((resolve) => {
			refuse = () => resolve({ status: "rejected", message: "Not now." });
		}),
	);
	await press("Delete");
	expect(guard.current?.()).toBe("busy");
	await act(async () => refuse());
	expect(guard.current).toBeNull();
	expect(screen.getByRole("alert").textContent).toBe("Not now.");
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
it("says that a change runs while it does, and what to finish once it was refused", async () => {
	save();
	const { structured } = entries();
	await renderStudio([structured]);
	let answer = (_: Awaited<ReturnType<SessionCore["commit"]>>) => {};
	const hold = () =>
		commit.mockReturnValueOnce(
			new Promise((resolve) => {
				answer = resolve;
			}),
		);
	const dialog = () => screen.getByRole("dialog").textContent;
	const running = "A change is still running. Wait for it to finish.";
	await press("Actions for filter");
	hold();
	await press("Delete");
	for (const entry of ["Export project", "Open Project"]) {
		await press(entry);
		expect(dialog()).toContain(running);
		expect(dialog()).not.toContain("Finish or discard");
		if (entry === "Export project") await press("Cancel");
	}
	// The dialog goes on by itself.
	await act(async () => answer({ status: "rejected", message: "Not now." }));
	expect(dialog()).not.toContain(running);
	expect(screen.getByLabelText("Workflow file")).toBeTruthy();
	await press("Cancel");

	await press("Add argument to filter");
	await press("minimum");
	const value = screen.getByRole("spinbutton");
	hold();
	await act(async () => {
		fireEvent.change(value, { target: { value: "5" } });
		fireEvent.blur(value);
	});
	await press("Open Project");
	expect(dialog()).toContain(running);
	await act(async () => answer({ status: "rejected", message: "Not now." }));
	expect(dialog()).toContain("Finish or discard the unsaved card edit first.");
});
