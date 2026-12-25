import type { SessionCore, StructuredGraph } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { ActiveProvider, LeaveGuard } from "@/features/shell/shell";
import { stubLocks } from "@/test/canvas";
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
	expect(guard.current?.()).toBe(false);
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
/** Choose a graph file, as if from the browser's dialog. */
async function chooseFile(text: string) {
	const files = [new File([text], "graph.json")];
	const input = screen.getByLabelText<HTMLInputElement>("Graph file");
	await act(async () => {
		fireEvent.change(input, { target: { files } });
		await files[0]?.text();
	});
}
const openFile = () =>
	screen.getByRole<HTMLButtonElement>("button", { name: "Open Project" });
it("offers to open a file only while no card is being edited", async () => {
	save();
	const { original, structured } = entries();
	const { choose } = await renderStudio([original, structured]);
	await choose(structured);
	expect(openFile().disabled).toBe(false);
	await press("Rename filter");
	expect(openFile().disabled).toBe(true);
	fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
	expect(openFile().disabled).toBe(false);
	await choose(original);
	expect(screen.queryByRole("button", { name: "Open Project" })).toBeNull();
});
it("replaces the graph only once the user confirms, with a history of its own", async () => {
	save();
	const { original, structured } = entries();
	const { choose } = await renderStudio([original, structured]);
	await choose(structured);
	await press("Actions for filter");
	await press("Delete");
	await chooseFile("{}");
	expect(screen.getByText(/Your graph is unchanged/)).toBeTruthy();
	await choose(original);
	await choose(structured);
	expect(screen.queryByText(/Your graph is unchanged/)).toBeNull();
	await chooseFile(localStorage.getItem("studio.structured") ?? "");
	expect(screen.queryByRole("article", { name: "filter" })).toBeNull();
	await press("Replace graph");
	expect(screen.getByRole("article", { name: "filter" })).toBeTruthy();
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "Undo" }).disabled,
	).toBe(true);
});
it("keeps the canvas and its file entries from being used while a file loads", async () => {
	save();
	const { structured } = entries();
	await renderStudio([structured]);
	let loaded = (_text: string) => {};
	const file = new File([], "graph.json");
	file.text = () =>
		new Promise((resolve) => {
			loaded = resolve;
		});
	const inert = () =>
		screen.getByRole("region", { name: "Workflow" }).hasAttribute("inert");
	const fileEntries = () =>
		["Open Project", "Export project"].map(
			(name) =>
				screen.getByRole<HTMLButtonElement>("button", { name }).disabled,
		);
	expect([inert(), ...fileEntries()]).toEqual([false, false, false]);
	await act(async () =>
		fireEvent.change(screen.getByLabelText("Graph file"), {
			target: { files: [file] },
		}),
	);
	expect([inert(), ...fileEntries()]).toEqual([true, true, true]);
	await act(async () => loaded("not a graph"));
	expect([inert(), ...fileEntries()]).toEqual([false, false, false]);
});
it("saves a graph that replaced another one, and nothing before the user confirms", async () => {
	stubLocks();
	save();
	const { structured } = entries();
	await renderStudio([structured]);
	const stored = () =>
		JSON.parse(localStorage.getItem("studio.structured") ?? "").graphId;
	const empty = { format: "structured-1", revision: 0, next: 1, items: [] };
	await chooseFile(JSON.stringify({ ...empty, graphId: "other" }));
	expect(stored()).toBe("saved");
	await press("Replace graph");
	expect(stored()).toBe("other");
});
