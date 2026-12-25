import type {
	EditResult,
	GraphCommand,
	StudioSession,
} from "@analytics-studio/sdk";
import { EditorView } from "@codemirror/view";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LeaveGuard } from "@/features/shell/shell";
import { button, Canvas, card, gate, settle, stubDialogs } from "@/test/canvas";
import { openBike, openEnso, openStructured } from "@/test/real-sessions";

import { Workflow } from "./workflow";

beforeEach(stubDialogs);
// jsdom has no layout, which CodeMirror measures.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});

const lines = (...text: string[]) => text.join("\n");
const stations = 'stations = sample("Bike trips")';
const sum = 'total = sum(stations, column="Trips")';
async function commit(session: StudioSession, command: GraphCommand) {
	const { graphId, revision } = session.read().graph;
	const edit = { graphId, baseRevision: revision, commands: [command] };
	expect(await session.commit(edit)).toMatchObject({ status: "committed" });
}
const id = (session: StudioSession, name: string) =>
	session.read().graph.nodes.find((n) => n.name === name)?.id ?? "";
const output = (session: StudioSession, name: string) => ({
	nodeId: id(session, name),
	portId: "result",
});
/** Two tables, a number, a filter of the first table and a join of both. */
async function structured() {
	const { session } = await openStructured();
	const add = (operationId: string, from: string, values: string[]) =>
		commit(session, {
			kind: "create",
			operationId,
			name: operationId,
			producer: output(session, from),
			values,
		});
	await add("filter", "table", [""]);
	await add("join", "filter", []);
	await commit(session, {
		kind: "setInput",
		target: { nodeId: id(session, "join"), portId: "right" },
		binding: { kind: "connection", source: output(session, "other") },
	});
	return session;
}
/** What each project offers. The names differ, the behaviour does not. */
const cases = [
	[
		"Bike",
		{
			open: async () => openBike(lines(stations, sum)).session,
			wire: ["stations", "total"],
			choice: "Insert filter",
			added: "busy",
			fixed: "stations",
			reason: "Only the filter can be bypassed.",
		},
	],
	[
		"Structured",
		{
			open: async () => {
				const { session } = await openStructured();
				await commit(session, {
					kind: "create",
					operationId: "join",
					name: "join",
					producer: output(session, "table"),
					values: [],
				});
				return session;
			},
			wire: ["table", "join"],
			choice: "Filter",
			added: "filter",
			fixed: "table",
			reason: "Only a filter can be bypassed or moved.",
		},
	],
] as const;
const alert = () => screen.getByRole("alert");
/** The one menu that is open. */
const menu = () =>
	screen.getByRole("button", { expanded: true, name: /^Actions for / })
		.parentElement as HTMLElement;
const entry = (name: string) => within(menu()).getByRole("button", { name });
async function openMenu(name: string) {
	fireEvent.click(button(`Actions for ${name}`));
	await settle();
}
/** Hold the next edit back until its answer is given. The graph stays as it is. */
function holdCommit(session: StudioSession) {
	let answer!: (result: EditResult) => void;
	vi.spyOn(session, "commit").mockReturnValueOnce(
		new Promise((resolve) => {
			answer = resolve;
		}),
	);
	const give = (result: EditResult) => act(async () => answer(result));
	return {
		refuse: () => give({ status: "rejected", message: "Not now." }),
		accept: () =>
			give({ status: "committed", revision: 0, description: "", affected: [] }),
	};
}
/** What the canvas itself says, outside every menu. */
const canvasAlert = () =>
	within(screen.getByRole("region", { name: "Workflow" })).getByRole("alert");
const describedBy = (el: HTMLElement) =>
	document.getElementById(el.getAttribute("aria-describedby") ?? "")
		?.textContent;

describe.each(cases)(
	"%s",
	(_, { open, wire, choice, added, fixed, reason }) => {
		const [from, to] = wire;
		it.each(["wire", "card menu"])(
			"inserts from the %s through the component browser, and goes to the new card",
			async (where) => {
				const session = await open();
				render(<Canvas session={session} />);
				if (where === "wire") {
					button(`Insert between ${from} and ${to}`).focus();
					fireEvent.click(button(`Insert between ${from} and ${to}`));
				} else {
					await openMenu(to);
					fireEvent.click(entry(`Insert before ${to}`));
				}
				await settle();
				const dialog = screen.getByRole("dialog", {
					name: `Insert between ${from} and ${to}`,
				});
				expect(document.activeElement).toBe(screen.getByRole("searchbox"));
				fireEvent.click(within(dialog).getByRole("button", { name: choice }));
				await waitFor(() => expect(document.activeElement).toBe(card(added)));
				await settle();
				expect(document.activeElement).toBe(card(added));
				expect(screen.queryByRole("dialog")).toBeNull();
				const { nodes } = session.read().graph;
				const source = (name: string) =>
					nodes.find((n) => n.name === name)?.inputs[0]?.binding;
				expect(source(to)).toMatchObject({
					source: { nodeId: id(session, added) },
				});
				expect(source(added)).toMatchObject({
					source: { nodeId: id(session, from) },
				});
			},
		);
		it("returns to where the insertion started when it is cancelled", async () => {
			render(<Canvas session={await open()} />);
			const plus = button(`Insert between ${from} and ${to}`);
			plus.focus();
			fireEvent.click(plus);
			await settle();
			fireEvent.click(button("Cancel"));
			await settle();
			expect(document.activeElement).toBe(plus);
			await openMenu(to);
			fireEvent.click(entry(`Insert before ${to}`));
			await settle();
			// The menu has closed, so its button is what remains.
			expect(screen.queryByText("Bypass")).toBeNull();
			fireEvent.click(button("Cancel"));
			await settle();
			expect(document.activeElement).toBe(button(`Actions for ${to}`));
		});
		it("keeps the browser open with the reason when an insertion is refused", async () => {
			const session = await open();
			render(<Canvas session={session} />);
			fireEvent.click(button(`Insert between ${from} and ${to}`));
			await settle();
			vi.spyOn(session, "commit").mockResolvedValueOnce({
				status: "rejected",
				message: "Not now.",
			});
			await act(async () => fireEvent.click(button(choice)));
			await settle();
			expect(alert().textContent).toBe("Not now.");
			expect(screen.getByRole("dialog")).toBeTruthy();
			// An insertion that does nothing must not look as if it had worked.
			vi.spyOn(session, "commit").mockResolvedValueOnce({
				status: "unchanged",
			});
			await act(async () => fireEvent.click(button(choice)));
			await settle();
			expect(alert().textContent).toBe("This changes nothing.");
			await act(async () => fireEvent.click(button(choice)));
			await waitFor(() => expect(card(added)).toBeTruthy());
		});
		it("bypasses from the card menu without a dialog, and undoes it in one step", async () => {
			const session = await open();
			const before = session.read().graph.nodes;
			render(<Canvas session={session} />);
			fireEvent.click(button(`Insert between ${from} and ${to}`));
			await settle();
			fireEvent.click(button(choice));
			await waitFor(() => expect(card(added)).toBeTruthy());
			await settle();
			const inserted = session.read().graph.nodes;
			await openMenu(added);
			expect(screen.queryByRole("dialog")).toBeNull();
			await act(async () => fireEvent.click(entry("Bypass")));
			await waitFor(() =>
				expect(screen.queryByRole("article", { name: added })).toBeNull(),
			);
			expect(session.read().graph.nodes).toEqual(before);
			// The card that was used has gone, as after a deletion.
			await waitFor(() =>
				expect(document.activeElement).toBe(button("Add source")),
			);
			await act(() => session.undo());
			expect(session.read().graph.nodes).toEqual(inserted);
		});
		it("shows Bypass with the reason where it is impossible, and Delete", async () => {
			const session = await open();
			const { graph } = session.read();
			render(<Canvas session={session} />);
			await openMenu(fixed);
			const bypass = entry("Bypass");
			expect(bypass.getAttribute("aria-disabled")).toBe("true");
			expect(describedBy(bypass)?.trim()).toBe(reason);
			await act(async () => fireEvent.click(bypass));
			expect(session.read().graph).toBe(graph);
			await act(async () => fireEvent.click(entry("Delete")));
			await waitFor(() =>
				expect(screen.queryByRole("article", { name: fixed })).toBeNull(),
			);
		});
		it("explains a refused action in the menu, each time", async () => {
			const session = await open();
			render(<Canvas session={session} />);
			await openMenu(fixed);
			const refuse = vi.spyOn(session, "commit").mockResolvedValue({
				status: "rejected",
				message: "Not now.",
			});
			entry("Delete").focus();
			await act(async () => fireEvent.click(entry("Delete")));
			const first = alert();
			expect(first.textContent).toBe("Not now.");
			expect(document.activeElement).toBe(entry("Delete"));
			await act(async () => fireEvent.click(entry("Delete")));
			expect(refuse).toHaveBeenCalledTimes(2);
			expect(alert().textContent).toBe("Not now.");
			expect(alert()).not.toBe(first);
			fireEvent.keyDown(entry("Delete"), { key: "Escape" });
			await settle();
			expect(document.activeElement).toBe(button(`Actions for ${fixed}`));
			await openMenu(fixed);
			expect(screen.queryByRole("alert")).toBeNull();
		});
		it.each(["Escape", "a click elsewhere", "its icon"])(
			"says on the canvas what became of an edit whose menu was closed by %s",
			async (how) => {
				const session = await open();
				render(
					<>
						<Canvas session={session} />
						<button type="button">Elsewhere</button>
					</>,
				);
				await openMenu(fixed);
				const { refuse } = holdCommit(session);
				entry("Delete").focus();
				await act(async () => fireEvent.click(entry("Delete")));
				if (how === "Escape")
					fireEvent.keyDown(entry("Delete"), { key: "Escape" });
				else if (how === "its icon")
					fireEvent.click(button(`Actions for ${fixed}`));
				else act(() => button("Elsewhere").focus());
				await settle();
				expect(document.querySelector(".step-actions")).toBeNull();
				await refuse();
				expect(canvasAlert().textContent).toBe("Not now.");
				await settle();
				// Only a user who has gone nowhere else is taken back to the card.
				expect(document.activeElement).toBe(
					how === "a click elsewhere" ? button("Elsewhere") : card(fixed),
				);
				// The next edit starts without it.
				await openMenu(fixed);
				expect(menu().querySelector("[role=alert]")).toBeNull();
				await act(async () => fireEvent.click(entry("Delete")));
				await settle();
				expect(screen.queryByText("Not now.")).toBeNull();
			},
		);
		// Not every browser focuses a button that is clicked, and then the menu stays open.
		it.each([true, false])(
			"leaves the user where they went while an edit ran (from a focused entry: %s)",
			async (focused) => {
				const session = await open();
				render(
					<>
						<Canvas session={session} />
						<button type="button">Elsewhere</button>
					</>,
				);
				await openMenu(to);
				const { accept } = holdCommit(session);
				if (focused) entry("Delete").focus();
				await act(async () => fireEvent.click(entry("Delete")));
				act(() => button("Elsewhere").focus());
				await accept();
				await settle();
				expect(document.activeElement).toBe(button("Elsewhere"));
				expect(screen.queryByRole("alert")).toBeNull();
				expect(document.querySelector(".step-actions")).toBeNull();
			},
		);
		it("says on the canvas what became of an insertion whose picker has gone", async () => {
			const session = await open();
			render(<Canvas session={session} />);
			fireEvent.click(button(`Insert between ${from} and ${to}`));
			await settle();
			const { refuse } = holdCommit(session);
			await act(async () => fireEvent.click(button(choice)));
			// A browser closes a dialog on the second Escape, whatever the page says.
			act(() => screen.getByRole<HTMLDialogElement>("dialog").close());
			await settle();
			await refuse();
			expect(canvasAlert().textContent).toBe("Not now.");
		});
		it.each(["the key", "the icon"])(
			"goes back to the card when its deletion by %s is refused",
			async (how) => {
				const session = await open();
				render(<Canvas session={session} />);
				act(() => card(fixed).focus());
				const { refuse } = holdCommit(session);
				if (how === "the key")
					fireEvent.keyDown(card(fixed), { key: "Delete" });
				else {
					button(`Delete ${fixed}`).focus();
					fireEvent.click(button(`Delete ${fixed}`));
				}
				await settle();
				await refuse();
				await settle();
				expect(canvasAlert().textContent).toBe("Not now.");
				expect(document.activeElement).toBe(card(fixed));
			},
		);
		it("takes a refusal off the canvas once any later edit succeeds", async () => {
			const session = await open();
			render(<Canvas session={session} />);
			act(() => card(fixed).focus());
			const { refuse } = holdCommit(session);
			fireEvent.keyDown(card(fixed), { key: "Delete" });
			await refuse();
			expect(canvasAlert().textContent).toBe("Not now.");
			// This one comes from the card itself, and is refused first.
			fireEvent.click(button(`Rename ${from}`));
			const name = screen.getByLabelText<HTMLInputElement>("Name");
			fireEvent.change(name, { target: { value: to } });
			await act(async () => name.form?.requestSubmit());
			await settle();
			expect(screen.getByText("Not now.")).toBeTruthy();
			fireEvent.change(name, { target: { value: "renamed" } });
			await act(async () => name.form?.requestSubmit());
			await waitFor(() => expect(card("renamed")).toBeTruthy());
			expect(screen.queryByText("Not now.")).toBeNull();
		});
		it.each([true, false])(
			"goes to a step whose picker was forced shut only if the user went nowhere else (elsewhere: %s)",
			async (elsewhere) => {
				const session = await open();
				render(
					<>
						<Canvas session={session} />
						<button type="button">Elsewhere</button>
					</>,
				);
				fireEvent.click(button(`Insert between ${from} and ${to}`));
				await settle();
				const commit = session.commit;
				let run = () => {};
				vi.spyOn(session, "commit").mockImplementationOnce(
					(edit) =>
						new Promise((resolve) => {
							run = () => void commit(edit).then(resolve);
						}),
				);
				await act(async () => fireEvent.click(button(choice)));
				act(() => screen.getByRole<HTMLDialogElement>("dialog").close());
				if (elsewhere) act(() => button("Elsewhere").focus());
				await act(async () => run());
				await waitFor(() => expect(card(added)).toBeTruthy());
				await settle();
				expect(document.activeElement).toBe(
					elsewhere ? button("Elsewhere") : card(added),
				);
			},
		);
		it("counts an edit from a menu as running, so that nothing else can start", async () => {
			const session = await open();
			render(<Canvas session={session} />);
			await openMenu(fixed);
			const { refuse } = holdCommit(session);
			await act(async () => fireEvent.click(entry("Delete")));
			for (const name of [`Add step from ${from}`, `Rename ${to}`])
				expect(button(name).disabled).toBe(true);
			await refuse();
			expect(button(`Rename ${to}`).disabled).toBe(false);
		});
		it("keeps the menu for reading while a field is open if it leads to Code", async () => {
			const session = await open();
			const select = vi.fn();
			const { rerender } = render(<Canvas session={session} />);
			fireEvent.click(button(`Rename ${from}`));
			expect(button(`Actions for ${to}`)).toHaveProperty("disabled", true);
			const { document: code } = session.read();
			if (!code) return;
			rerender(<Canvas session={session} onSelect={select} />);
			await openMenu(to);
			const hint = "Press Enter or Escape in the open field first.";
			for (const name of [`Insert before ${to}`, "Bypass", "Delete"]) {
				expect(entry(name).getAttribute("aria-disabled")).toBe("true");
				expect(describedBy(entry(name))).toBe(hint);
			}
			fireEvent.click(entry("Show in Code"));
			expect(select).toHaveBeenCalledWith("total");
		});
	},
);

it("lets an insertion that Bike could not run be tried again", async () => {
	const { session, hold } = openBike(lines(stations, sum));
	render(<Canvas session={session} />);
	fireEvent.click(button("Insert between stations and total"));
	await settle();
	const { fail } = hold();
	fireEvent.click(button("Insert filter"));
	await waitFor(() => expect(session.read().pending).toBeDefined());
	const search = () => screen.getByRole<HTMLInputElement>("searchbox");
	expect(search().disabled).toBe(true);
	const dialog = screen.getByRole("dialog");
	// Escape must not hide what an edit that is running says in the end.
	expect(fireEvent(dialog, new Event("cancel", { cancelable: true }))).toBe(
		false,
	);
	await act(async () => fail());
	await settle();
	expect(alert().textContent).toContain("Query failed.");
	await waitFor(() => expect(search().disabled).toBe(false));
	fireEvent.click(button("Insert filter"));
	await waitFor(() => expect(document.activeElement).toBe(card("busy")));
	expect(session.read().document?.source).toContain("at_least=200");
});
it("keeps the card menu open with the reason when Bike cannot run a bypass", async () => {
	const { session, hold } = openBike();
	render(<Canvas session={session} />);
	await openMenu("busy");
	const { fail } = hold();
	entry("Bypass").focus();
	fireEvent.click(entry("Bypass"));
	await waitFor(() => expect(session.read().pending).toBeDefined());
	// The user's place in the menu stays while the edit runs.
	expect(document.activeElement).toBe(entry("Bypass"));
	await act(async () => fail());
	await settle();
	expect(alert().textContent).toContain("Query failed.");
	expect(document.activeElement).toBe(entry("Bypass"));
	await act(async () => fireEvent.click(entry("Bypass")));
	await waitFor(() =>
		expect(screen.queryByRole("article", { name: "busy" })).toBeNull(),
	);
});
it("offers nothing on Enso that its server cannot do", async () => {
	const { session } = await openEnso();
	render(<Canvas session={session} onSelect={() => {}} />);
	const { inputs } = session.read().graph.nodes[1] ?? {};
	expect(inputs?.[0]?.binding.kind).toBe("connection");
	expect(screen.queryByRole("button", { name: /^Insert/ })).toBeNull();
	await openMenu("rest");
	expect(
		within(menu())
			.getAllByRole("button")
			.map((b) => b.textContent)
			.filter(Boolean),
	).toEqual(["Show in Code"]);
});

describe("Structured's own actions", () => {
	it("moves a filter from the card menu, and says why it cannot go elsewhere", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		await openMenu("filter");
		expect(
			screen.getByRole("heading", { name: "Move filter to" }),
		).toBeTruthy();
		const here = entry("join.table");
		expect(here.getAttribute("aria-disabled")).toBe("true");
		expect(describedBy(here)?.trim()).toBe("Already connected.");
		await act(async () => fireEvent.click(entry("join.right")));
		await settle();
		const join = session.read().graph.nodes.find((n) => n.name === "join");
		expect(join?.inputs.map((p) => p.binding)).toMatchObject([
			{ source: output(session, "table") },
			{ source: output(session, "filter") },
		]);
		// The card is still there, so the user stays at its menu.
		expect(document.activeElement).toBe(button("Actions for filter"));
	});
	const inputMenu = () =>
		within(screen.getByRole("dialog", { name: "Graph actions" }));
	async function openInput(name: string) {
		const port = button(name);
		port.focus();
		fireEvent.click(port);
		await settle();
		return port;
	}
	it("connects an input from its menu, with the reasons for the other outputs", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		const port = await openInput("table · table");
		const menu = inputMenu();
		expect(menu.getByText("Connect from")).toBeTruthy();
		const reasons = ["table", "filter", "join"].map((name) => {
			const choice = menu.getByRole("button", { name });
			expect(choice.getAttribute("aria-disabled")).toBe("true");
			return describedBy(choice)?.trim();
		});
		expect(reasons).toEqual([
			"Already connected.",
			"This edit would create a cycle.",
			"This edit would create a cycle.",
		]);
		await act(async () =>
			fireEvent.click(menu.getByRole("button", { name: "other" })),
		);
		await settle();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(port);
		expect(port.textContent).toBe("table · other");
	});
	it("swaps two inputs from the menu of one", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		await openInput("right · other");
		// Right is edited on the card, so the menu does not connect it.
		expect(inputMenu().queryByText("Connect from")).toBeNull();
		fireEvent.click(inputMenu().getByRole("button", { name: "Swap inputs" }));
		await settle();
		await act(async () =>
			fireEvent.click(inputMenu().getByRole("button", { name: "join.table" })),
		);
		await settle();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(button("right · filter")).toBeTruthy();
		await act(() => session.undo());
		expect(button("right · other")).toBeTruthy();
	});
	it("inserts on an input that has no + of its own", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		expect(
			screen.queryByRole("button", { name: "Insert between other and join" }),
		).toBeNull();
		const port = await openInput("right · other");
		fireEvent.click(inputMenu().getByRole("button", { name: "Insert step" }));
		await settle();
		expect(
			screen.getByRole("dialog", { name: "Insert between other and join" }),
		).toBeTruthy();
		fireEvent.click(button("Cancel"));
		await settle();
		expect(document.activeElement).toBe(port);
		await openInput("right · other");
		fireEvent.click(inputMenu().getByRole("button", { name: "Insert step" }));
		await settle();
		fireEvent.click(button("Join"));
		await waitFor(() => expect(document.activeElement).toBe(card("join2")));
	});
	it("opens again at once, before the browser says that it has closed", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		await openInput("table · table");
		fireEvent.click(button("Cancel"));
		fireEvent.click(button("table · table"));
		expect(inputMenu().getByText("Connect from")).toBeTruthy();
		// The event of the first menu arrives now.
		await settle();
		expect(inputMenu().getByText("Connect from")).toBeTruthy();
		expect(inputMenu().getByRole("button", { name: "Insert step" })).toBe(
			document.activeElement,
		);
	});
	it("says on the canvas what became of a connection whose menu has gone", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		await openInput("table · table");
		const { refuse } = holdCommit(session);
		await act(async () =>
			fireEvent.click(inputMenu().getByRole("button", { name: "other" })),
		);
		act(() => screen.getByRole<HTMLDialogElement>("dialog").close());
		await settle();
		await refuse();
		expect(canvasAlert().textContent).toBe("Not now.");
	});
	it("points to the card for an argument that is edited there", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		await openInput("minimum · Unbound");
		expect(
			inputMenu().getByText("Use + on the card to add minimum."),
		).toBeTruthy();
		expect(
			inputMenu()
				.getAllByRole("button")
				.map((b) => b.textContent),
		).toEqual(["Cancel"]);
	});
	it("keeps the input menu open with the reason, and announces it again", async () => {
		const session = await structured();
		render(<Canvas session={session} />);
		await openInput("table · table");
		vi.spyOn(session, "commit").mockResolvedValue({
			status: "rejected",
			message: "Not now.",
		});
		const choice = () => inputMenu().getByRole("button", { name: "other" });
		await act(async () => fireEvent.click(choice()));
		const first = alert();
		expect(first.textContent).toBe("Not now.");
		await act(async () => fireEvent.click(choice()));
		expect(alert()).not.toBe(first);
	});
});
it("says so too when Code changes before a menu has its choices", async () => {
	const { session } = openBike();
	render(<Canvas session={session} onSelect={() => {}} />);
	const { release } = gate(session);
	await openMenu("busy");
	expect(menu().textContent).toContain("Loading actions…");
	act(() => session.source?.change("stations = "));
	expect(menu().textContent).toContain("Nothing can be edited right now.");
	expect(screen.queryByText("Loading actions…")).toBeNull();
	// The ranges of the document no longer fit what Code shows.
	expect(screen.queryByRole("button", { name: "Show in Code" })).toBeNull();
	act(() => session.source?.discard());
	await release();
	expect(screen.queryByText("Nothing can be edited right now.")).toBeNull();
	expect(entry("Bypass")).toBeTruthy();
});
it("lets the canvas hear that the user went from the menu to Code", async () => {
	const { session } = openBike();
	render(
		<>
			<Canvas
				session={session}
				// The editor takes the focus after the menu has gone.
				onSelect={() => setTimeout(() => screen.getByLabelText("Code").focus())}
			/>
			<textarea aria-label="Code" />
		</>,
	);
	button("Actions for busy").focus();
	await openMenu("busy");
	entry("Show in Code").focus();
	expect(card("busy").dataset.selected).toBe("true");
	fireEvent.click(entry("Show in Code"));
	await settle();
	expect(document.activeElement).toBe(screen.getByLabelText("Code"));
	expect(card("busy").dataset.selected).toBe("false");
});
it("keeps the project and its Code while a bypass runs on Bike", async () => {
	const { engine, session, hold } = openBike();
	const guard: { current: (() => boolean) | null } = { current: null };
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	render(
		<LeaveGuard.Provider value={guard}>
			<Workflow session={session} />
		</LeaveGuard.Provider>,
	);
	fireEvent.click(button("Code"));
	const view = EditorView.findFromDOM(
		await screen.findByRole("textbox", { name: "Workflow source" }),
	);
	if (!view) throw Error("Missing editor");
	const type = () =>
		act(() => view.dispatch({ changes: { from: 0, insert: "# note\n" } }));
	const { source } = engine.read();
	await openMenu("busy");
	const { fail } = hold();
	fireEvent.click(entry("Bypass"));
	await waitFor(() => expect(session.read().pending).toBeDefined());
	fireEvent.keyDown(entry("Bypass"), { key: "Escape" });
	// Switching is refused without a question, as while a wire is being connected.
	expect(guard.current?.()).toBe("busy");
	expect(confirm).not.toHaveBeenCalled();
	type();
	expect(view.state.doc.toString()).toBe(source);
	await act(async () => fail());
	await settle();
	expect(canvasAlert().textContent).toContain("Query failed.");
	expect(guard.current).toBeNull();
	type();
	expect(view.state.doc.toString()).toContain("# note");
	confirm.mockRestore();
});
it("says that nothing can be edited instead of loading for ever", async () => {
	const { session, hold } = openBike();
	render(<Canvas session={session} onSelect={() => {}} />);
	// The menu still leads to Code while an edit runs, so it can be opened.
	const { release } = hold();
	const { graph } = session.read();
	const edit = session.commit({
		graphId: graph.graphId,
		baseRevision: graph.revision,
		commands: [{ kind: "rename", nodeId: "minimum", name: "limit" }],
	});
	await openMenu("busy");
	expect(screen.queryByText("Loading actions…")).toBeNull();
	expect(menu().textContent).toContain("Nothing can be edited right now.");
	expect(entry("Show in Code").getAttribute("aria-disabled")).toBeNull();
	await act(async () => release());
	expect(await edit).toMatchObject({ status: "committed" });
	await settle();
	expect(screen.queryByText("Nothing can be edited right now.")).toBeNull();
	expect(entry("Bypass")).toBeTruthy();
});
