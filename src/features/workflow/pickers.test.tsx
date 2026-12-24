import type { GraphCommand, StudioSession } from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { button, Canvas, card, gate, settle, stubDialogs } from "@/test/canvas";
import { openBike, openEnso, openStructured } from "@/test/real-sessions";

type Project = { readonly session: StudioSession };
/** What each project offers. The names differ, the behaviour does not. */
interface Case {
	open(): Project | Promise<Project>;
	/** A source to add, its card, and whether it waits for a value. */
	readonly source: readonly [choice: RegExp, card: string];
	/** An output, a component to add to it and its card. */
	readonly add: readonly [from: string, choice: RegExp, card: string];
	/** An output, an input that takes it and, where there is one, an input that does not. */
	readonly wire: {
		readonly from: string;
		readonly to: readonly [card: string, input: string];
		readonly refused?: readonly [card: string, input: string];
	};
}
const stations = 'stations = sample("Bike trips")';
const cases: [string, Case][] = [
	[
		"Bike",
		{
			open: () =>
				openBike(
					'stations = sample("Bike trips")\nminimum = 200\nbusy = stations.filter(column="Trips", at_least=200)',
				),
			source: [/^Sum · from busy$/, "total"],
			add: ["stations", /^Sum · from stations$/, "total"],
			wire: {
				from: "minimum",
				to: ["busy", "at_least"],
				refused: ["busy", "table"],
			},
		},
	],
	[
		"Structured",
		{
			async open() {
				const project = await openStructured();
				const { session } = project;
				const { graphId, revision } = session.read().graph;
				const producer = { nodeId: "n1", portId: "result" };
				const context = { kind: "append", producer } as const;
				const found = await session.discover({ graphId, revision, context });
				if (found.kind !== "components") throw Error(found.kind);
				const join = found.components.find((c) => c.label === "Join");
				if (!join) throw Error("Expected Join");
				await session.calls.start(join);
				return project;
			},
			source: [/^Number$/, "number"],
			add: ["other", /^Filter · from other$/, "filter"],
			wire: {
				from: "other",
				to: ["join", "right"],
			},
		},
	],
	[
		"Enso",
		{
			async open() {
				const project = await openEnso();
				const { source } = project.session;
				source?.change("trips = table\nrides = table\nrest = trips.drop 2");
				await source?.submit();
				return project;
			},
			source: [/^Table\.new$/, "new"],
			add: ["trips", /^row_count · from trips$/, "row_count"],
			wire: {
				from: "rides",
				to: ["rest", "self"],
			},
		},
	],
];
async function commit(session: StudioSession, command: GraphCommand) {
	const { graphId, revision } = session.read().graph;
	const edit = { graphId, baseRevision: revision, commands: [command] };
	expect(await session.commit(edit)).toMatchObject({ status: "committed" });
}

beforeEach(stubDialogs);
const port = ([name, input]: readonly [string, string]) => {
	const found = card(name).querySelector<HTMLElement>(
		`[data-argument="${input}"], [data-input="${input}"]`,
	);
	if (!found) throw Error("Missing input");
	return found;
};
/** The first word of a component's name. */
const searchFor = (choice: RegExp) => {
	const [word] = /\w+/.exec(choice.source) ?? [];
	if (!word) throw Error("Missing word");
	return word;
};
/** Choose a component in the open picker, which can start with a few suggestions. */
async function pick(choice: RegExp) {
	fireEvent.change(await screen.findByRole("searchbox"), {
		target: { value: searchFor(choice) },
	});
	fireEvent.click(await screen.findByRole("button", { name: choice }));
}
/** The user goes to another window. The browser keeps the active element, which hears that
 * it lost the focus, and gives the focus back when the user returns. */
function leaveWindow() {
	const field = document.activeElement ?? document.body;
	const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
	onTestFinished(() => focused.mockRestore());
	fireEvent.blur(field);
	fireEvent(window, new Event("blur"));
	return () => {
		focused.mockReturnValue(true);
		fireEvent(window, new Event("focus"));
		fireEvent.focus(document.activeElement ?? document.body);
	};
}
/** Drag from an output with the pointer over a place, until it is dropped. */
async function drag(from: string, over: () => HTMLElement) {
	const handle = button(`Add step from ${from}`);
	const captured = new Set<number>();
	Object.assign(handle, {
		setPointerCapture: (id: number) => captured.add(id),
		hasPointerCapture: (id: number) => captured.has(id),
		releasePointerCapture: (id: number) => captured.delete(id),
	});
	const shape = new DOMRect(0, 0, 400, 400);
	const box = vi
		.spyOn(Element.prototype, "getBoundingClientRect")
		.mockImplementation(function (this: Element) {
			if (this === over()) return new DOMRect(100, 100, 20, 20);
			return this.matches(".canvas") ? shape : new DOMRect(300, 300, 10, 10);
		});
	const seen = vi
		.spyOn(Element.prototype, "getClientRects")
		.mockReturnValue([shape] as unknown as DOMRectList);
	const size = vi
		.spyOn(Element.prototype, "clientWidth", "get")
		.mockReturnValue(400);
	const tall = vi
		.spyOn(Element.prototype, "clientHeight", "get")
		.mockReturnValue(400);
	const under = document.elementFromPoint;
	document.elementFromPoint = () => over();
	onTestFinished(() => {
		for (const spy of [box, seen, size, tall]) spy.mockRestore();
		document.elementFromPoint = under;
	});
	const at = (clientX: number, clientY: number) => ({
		pointerId: 1,
		isPrimary: true,
		button: 0,
		clientX,
		clientY,
	});
	fireEvent.pointerDown(handle, at(305, 305));
	fireEvent.pointerMove(handle, at(200, 200));
	fireEvent.pointerMove(handle, at(110, 110));
	return {
		async drop() {
			fireEvent.pointerUp(handle, at(110, 110));
			fireEvent.click(handle, { detail: 1 });
			await settle();
		},
	};
}
async function show({ open }: Case) {
	const project = await open();
	render(<Canvas session={project.session} />);
	return project;
}

describe.each(cases)("%s", (name, project) => {
	it.each(["source", "output"])(
		"moves the focus to a card added from its %s button",
		async (kind) => {
			const { session } = await show(project);
			const [choice, added] =
				kind === "source" ? project.source : project.add.slice(1);
			const trigger =
				kind === "source" ? "Add source" : `Add step from ${project.add[0]}`;
			button(trigger).focus();
			fireEvent.click(button(trigger));
			await pick(choice as RegExp);
			await waitFor(() =>
				expect(document.activeElement).toBe(card(added as string)),
			);
			await waitFor(() => expect(session.read().calls.pending).toBeUndefined());
			await settle();
			expect(document.activeElement).toBe(card(added as string));
		},
	);
	it("asks once per drag, and marks the inputs when the answer arrives", async () => {
		const { session } = await show(project);
		const { queries, release } = gate(session);
		const { from, to, refused } = project.wire;
		const { drop } = await drag(from, () => port(to));
		expect(queries("targets")).toBe(1);
		expect(port(to).dataset.eligible).toBeUndefined();
		expect(document.querySelector(".connection-hint")?.textContent).toContain(
			"Drop to check this connection",
		);
		await release();
		expect(port(to).dataset.eligible).toBe("true");
		if (refused) expect(port(refused).dataset.eligible).toBe("false");
		expect(
			document.querySelector(".connection-hint")?.textContent,
		).not.toContain("Drop to check");
		await drop();
		expect(document.querySelector("[data-eligible]")).toBeNull();
		expect(screen.queryByText("Checking connections…")).toBeNull();
		fireEvent.click(await screen.findByRole("button", { name: /^Connect · / }));
		await waitFor(() => {
			const { nodes } = session.read().graph;
			const node = nodes.find((n) => n.name === to[0]);
			expect(node?.inputs.find((p) => p.id === to[1])?.binding).toMatchObject({
				source: { nodeId: nodes.find((n) => n.name === from)?.id },
			});
		});
		expect(queries("targets")).toBe(1);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});
	it("completes an early drop with the query that is on its way", async () => {
		const { session } = await show(project);
		const { queries, release } = gate(session);
		const { from, to } = project.wire;
		const { drop } = await drag(from, () => port(to));
		await drop();
		expect(screen.getByRole("dialog").textContent).toContain(
			"Checking connections…",
		);
		await release();
		expect(screen.queryByText("Checking connections…")).toBeNull();
		const choices = screen.getAllByRole("button", { name: /^Connect · / });
		expect(choices).toHaveLength(1);
		expect(document.activeElement).toBe(choices[0]);
		expect(document.querySelector("[data-eligible]")).toBeNull();
		expect(queries("targets")).toBe(1);
	});
	it.each(["Cancel", "Escape"])(
		"drops the answer once the menu is closed with %s",
		async (how) => {
			const { session } = await show(project);
			const { release } = gate(session);
			const { from, to } = project.wire;
			const { drop } = await drag(from, () => port(to));
			await drop();
			const menu = screen.getByRole<HTMLDialogElement>("dialog");
			if (how === "Cancel") fireEvent.click(button("Cancel"));
			else {
				fireEvent(menu, new Event("cancel", { cancelable: true }));
				menu.close();
			}
			// The answer can come before the event that says that the dialog has closed.
			await release();
			expect(screen.queryByRole("dialog")).toBeNull();
			await settle();
			expect(document.querySelector(".connection-menu")).toBeNull();
		},
	);
	it("forgets a drag that Escape ended before its answer", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		const { from, to } = project.wire;
		const { drop } = await drag(from, () => port(to));
		fireEvent.keyDown(window, { key: "Escape" });
		await release();
		expect(document.querySelector("[data-eligible]")).toBeNull();
		await drop();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.querySelector(".connection-drag")).toBeNull();
	});
	it("ends a drag, its query and its menu when the graph moves on", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		const { from, to } = project.wire;
		const { drop } = await drag(from, () => port(to));
		const [node] = session.read().graph.nodes;
		const rename = (name: string) =>
			act(() =>
				commit(session, { kind: "rename", nodeId: node?.id ?? "", name }),
			);
		await rename("first");
		expect(document.querySelector(".connection-drag")).toBeNull();
		await release();
		expect(document.querySelector("[data-eligible]")).toBeNull();
		await drop();
		expect(screen.queryByRole("dialog")).toBeNull();
	});
	it("ends the drag and explains when its query fails", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		const { from, to } = project.wire;
		await drag(from, () => port(to));
		await release({ kind: "unavailable", message: "Not today." });
		expect(document.querySelector(".connection-drag")).toBeNull();
		expect(screen.getByRole("alert").textContent).toBe("Not today.");
	});
	it.each(["the keyboard", "a drag"])(
		"returns to the output after connecting it by %s",
		async (how) => {
			const { session } = await show(project);
			const { revision } = session.read().graph;
			const { from, to } = project.wire;
			const output = button(`Add step from ${from}`);
			output.focus();
			if (how === "a drag") await (await drag(from, () => port(to))).drop();
			else {
				fireEvent.click(output);
				await settle();
				fireEvent.click(button(/^Connect .* to an input…$/));
				await settle();
			}
			const choice = RegExp(`^Connect · .*${to[0]}.${to[1]}`);
			await act(async () => fireEvent.click(button(choice)));
			await waitFor(() =>
				expect(session.read().graph.revision).toBeGreaterThan(revision),
			);
			await settle();
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(document.activeElement).toBe(output);
		},
	);
	it.each([true, false])(
		"goes back to a refused connection only if nothing else has the focus (%s)",
		async (free) => {
			const { session } = await show(project);
			const output = button(`Add step from ${project.wire.from}`);
			output.focus();
			fireEvent.click(output);
			await settle();
			fireEvent.click(button(/^Connect .* to an input…$/));
			await settle();
			let refuse = () => {};
			vi.spyOn(session, "commit").mockReturnValueOnce(
				new Promise((resolve) => {
					refuse = () => resolve({ status: "rejected", message: "Not now." });
				}),
			);
			const { to } = project.wire;
			const choice = button(RegExp(`^Connect · .*${to[0]}.${to[1]}`));
			choice.focus();
			fireEvent.click(choice);
			await settle();
			// A browser takes the focus from a button that it disables.
			choice.blur();
			const elsewhere = screen.getByRole("dialog");
			elsewhere.tabIndex = -1;
			if (!free) elsewhere.focus();
			await act(async () => refuse());
			await settle();
			expect(screen.getByRole("alert").textContent).toBe("Not now.");
			expect(document.activeElement).toBe(free ? choice : elsewhere);
			// The same reason again is a new alert, so that it is announced again.
			const before = screen.getByRole("alert");
			vi.spyOn(session, "commit").mockResolvedValueOnce({
				status: "rejected",
				message: "Not now.",
			});
			await act(async () => fireEvent.click(choice));
			expect(screen.getByRole("alert").textContent).toBe("Not now.");
			expect(screen.getByRole("alert")).not.toBe(before);
			fireEvent.click(button("Cancel"));
			await settle();
			expect(document.activeElement).toBe(output);
			// The reason went with the menu that it was about.
			expect(screen.queryByText("Not now.")).toBeNull();
		},
	);
	it("says beside the output what became of a connection whose menu has closed", async () => {
		const { session } = await show(project);
		fireEvent.click(button(`Add step from ${project.wire.from}`));
		await settle();
		fireEvent.click(button(/^Connect .* to an input…$/));
		await settle();
		let lose = () => {};
		vi.spyOn(session, "commit").mockReturnValueOnce(
			new Promise((resolve) => {
				lose = () => resolve({ status: "unknown", message: "Reopen." });
			}),
		);
		const { to } = project.wire;
		fireEvent.click(button(RegExp(`^Connect · .*${to[0]}.${to[1]}`)));
		await settle();
		act(() => screen.getByRole<HTMLDialogElement>("dialog").close());
		await settle();
		await act(async () => lose());
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.getByRole("alert").textContent).toBe(
			"Reopen. Your change may have been saved.",
		);
	});
	it("returns to the output when Escape closes its connections", async () => {
		await show(project);
		const output = button(`Add step from ${project.wire.from}`);
		output.focus();
		fireEvent.click(output);
		await settle();
		fireEvent.click(button(/^Connect .* to an input…$/));
		await settle();
		const menu = screen.getByRole<HTMLDialogElement>("dialog");
		fireEvent(menu, new Event("cancel", { cancelable: true }));
		act(() => menu.close());
		await settle();
		expect(document.activeElement).toBe(output);
	});
	it("keeps the focus on Connect when components arrive after the picker was shown", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		fireEvent.click(button(`Add step from ${project.wire.from}`));
		await settle();
		const connect = button(/^Connect .* to an input…$/);
		expect(screen.getByText("Loading components…")).toBeTruthy();
		expect(document.activeElement).toBe(connect);
		await release();
		expect(screen.queryByText("Loading components…")).toBeNull();
		expect(document.activeElement).toBe(connect);
	});
	it("leaves the focus where the user moved it while components load", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		fireEvent.click(button(`Add step from ${project.add[0]}`));
		await settle();
		button("Cancel").focus();
		await release();
		expect(screen.getByRole("searchbox")).toBeTruthy();
		expect(document.activeElement).toBe(button("Cancel"));
	});
	it("disables every + with the reason while a field is open, and keeps a refused name", async () => {
		const { session } = await show(project);
		const { nodes } = session.read().graph;
		const pluses = () => [
			button("Add source"),
			...screen.getAllByRole<HTMLButtonElement>("button", {
				name: /^(Add step from|Insert between) /,
			}),
		];
		const hint = "Press Enter or Escape in the open field first.";
		expect(pluses().map((plus) => plus.disabled)).not.toContain(true);
		expect(screen.queryByText(hint)).toBeNull();
		const [node, other] = nodes;
		const count = nodes.length;
		fireEvent.click(button(`Rename ${node?.name}`));
		const field = screen.getByLabelText<HTMLInputElement>("Name");
		fireEvent.change(field, { target: { value: other?.name } });
		await act(async () => fireEvent.submit(field.form as HTMLFormElement));
		await screen.findByRole("alert");
		// The other names fade, because this field keeps them from opening.
		const text = button(`Rename ${other?.name}`);
		expect([text.disabled, text.dataset.paused]).toEqual([true, undefined]);
		expect(pluses().length).toBeGreaterThan(nodes.length);
		for (const plus of pluses()) {
			expect([plus.disabled, plus.title]).toEqual([true, hint]);
			expect(plus.nextElementSibling?.textContent).toBe(hint);
		}
		expect(field.isConnected).toBe(true);
		expect(field.value).toBe(other?.name);
		expect(session.read().graph.nodes).toHaveLength(count);
		fireEvent.keyDown(field, { key: "Escape" });
		await settle();
		expect(pluses().map((plus) => plus.disabled)).not.toContain(true);
		expect(screen.queryByText(hint)).toBeNull();
		// An output also takes connections, which its title says again.
		expect(button(`Add step from ${other?.name}`).title).toMatch(/^Drag to/);
	});
	it("starts to add a source in search, where Enter waits for the components", async () => {
		const { session } = await show(project);
		const { revision } = session.read().graph;
		const { release } = gate(session);
		fireEvent.click(button("Add source"));
		await settle();
		const search = screen.getByRole<HTMLInputElement>("searchbox");
		expect(document.activeElement).toBe(search);
		expect(screen.getByRole("status").textContent).toBe("Loading components…");
		fireEvent.change(search, {
			target: { value: searchFor(project.source[0]) },
		});
		fireEvent.keyDown(search, { key: "Enter" });
		await release();
		expect(screen.queryByText("Loading components…")).toBeNull();
		expect(screen.getByRole("searchbox")).toBe(search);
		expect(document.activeElement).toBe(search);
		expect(search.value).toBe(searchFor(project.source[0]));
		// The search that began before the answer also reaches a backend that has more.
		fireEvent.click(
			await screen.findByRole("button", { name: project.source[0] }),
		);
		await waitFor(() =>
			expect(document.activeElement).toBe(card(project.source[1])),
		);
		expect(session.read().graph.revision - revision).toBeLessThanOrEqual(1);
	});
	it("leaves the focus on Cancel if the user moved it there before a source came", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		fireEvent.click(button("Add source"));
		await settle();
		button("Cancel").focus();
		await release();
		expect(document.activeElement).toBe(button("Cancel"));
	});
	it("goes to Cancel when no source can be offered", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		fireEvent.click(button("Add source"));
		await settle();
		await release({ kind: "unavailable", message: "Not today." });
		expect(screen.getByRole("alert").textContent).toBe("Not today.");
		expect(document.activeElement).toBe(button("Cancel"));
	});
	it("keeps the picker and its search while the user is in another window", async () => {
		const { session } = await show(project);
		const { revision } = session.read().graph;
		const [from, choice, added] = project.add;
		const { release } = gate(session);
		fireEvent.click(button(`Add step from ${from}`));
		await settle();
		// Components can also arrive while the user is away.
		const back = leaveWindow();
		await release();
		const field = screen.getByRole<HTMLInputElement>("searchbox");
		expect(document.activeElement).toBe(button(/^Connect .* to an input…$/));
		back();
		act(() => field.focus());
		fireEvent.change(field, {
			target: { value: searchFor(choice) },
		});
		const again = leaveWindow();
		await settle();
		again();
		expect(document.activeElement).toBe(field);
		expect(field.value).toBe(searchFor(choice));
		expect(session.read().graph.revision).toBe(revision);
		fireEvent.click(await screen.findByRole("button", { name: choice }));
		await waitFor(() => expect(document.activeElement).toBe(card(added)));
	});
	it("keeps the wire menu, and its query, while the user is in another window", async () => {
		const { session } = await show(project);
		const { revision } = session.read().graph;
		const { queries, release } = gate(session);
		const { from, to } = project.wire;
		const { drop } = await drag(from, () => port(to));
		await drop();
		const back = leaveWindow();
		await release();
		back();
		const [choice] = screen.getAllByRole("button", { name: /^Connect · / });
		expect(document.activeElement).toBe(choice);
		expect(session.read().graph.revision).toBe(revision);
		expect(queries("targets")).toBe(1);
	});
	it("ends a drag when the user goes to another window", async () => {
		const { session } = await show(project);
		const { release } = gate(session);
		const { from, to } = project.wire;
		const { drop } = await drag(from, () => port(to));
		const back = leaveWindow();
		await release();
		back();
		expect(document.querySelector("[data-eligible]")).toBeNull();
		await drop();
		expect(screen.queryByRole("dialog")).toBeNull();
	});
	if (name !== "Enso")
		it("puts the focus in search when the project answers at once", async () => {
			await show(project);
			fireEvent.click(button(`Add step from ${project.add[0]}`));
			await settle();
			expect(document.activeElement).toBe(screen.getByRole("searchbox"));
		});
});

describe.each([
	["Bike", () => openBike(stations), cases[0]?.[1].add],
	["Enso", openEnso, cases[2]?.[1].add],
] as const)("%s", (_, open, add) => {
	it.each([
		["nothing else has the focus", true, false],
		["something else has it", false, false],
		["the user is in another window", true, true],
		["they left something with the focus for it", false, true],
	])(
		"focuses the card of a refused call only if it is free: %s",
		async (_, free, away) => {
			if (!add) throw Error("Missing component");
			const [from, choice, added] = add;
			const project = await open();
			const { session } = project;
			render(
				<>
					<Canvas session={session} />
					<input aria-label="Elsewhere" />
				</>,
			);
			fireEvent.click(button(`Add step from ${from}`));
			const { fail } =
				"server" in project ? project.server.hold() : project.hold();
			await pick(choice);
			await waitFor(() => expect(session.read().pending).toBeDefined());
			// A browser takes the focus from a button that it disables.
			if (free) (document.activeElement as HTMLElement).blur();
			else screen.getByLabelText("Elsewhere").focus();
			// Names stay readable while an edit runs that nobody made in a field.
			const text = button(`Rename ${from}`);
			expect([text.disabled, text.dataset.paused]).toEqual([true, "true"]);
			const back = away ? leaveWindow() : undefined;
			await act(async () => fail());
			await waitFor(() =>
				expect(session.read().calls.drafts[0]?.error).toBeTruthy(),
			);
			await settle();
			back?.();
			expect(document.activeElement).toBe(
				free ? card(added) : screen.getByLabelText("Elsewhere"),
			);
		},
	);
});

it("lists what extends a card in Bike's canvas picker, and adds it to that card", async () => {
	const { session } = openBike(stations);
	render(<Canvas session={session} />);
	fireEvent.click(button("Add source"));
	const choice = await screen.findByRole("button", {
		name: "Filter · from stations",
	});
	expect(choice.textContent).toBe("Filter · from stations");
	fireEvent.click(choice);
	await waitFor(() =>
		expect(session.read().document?.source).toContain("stations.filter("),
	);
});
it("offers no more sources on Bike once every slot is used", async () => {
	render(
		<Canvas
			session={
				openBike(
					'stations = sample("Bike trips")\nminimum = 200\nhigher = 300\nbusy = stations.filter(column="Trips", at_least=200)\ntotal = sum(busy, column="Trips")\notherTotal = sum(stations, column="Trips")',
				).session
			}
		/>,
	);
	expect(button("Add source").disabled).toBe(true);
	expect(button("Add source").title).toBe("No more compatible operations");
});
it("keeps the wire menu open with the reason when Bike cannot run the change", async () => {
	const { session, hold } = openBike();
	render(<Canvas session={session} />);
	button("Add step from stations").focus();
	const { drop } = await drag("stations", () => port(["total", "table"]));
	await drop();
	const { fail } = hold();
	fireEvent.click(await screen.findByRole("button", { name: /^Connect · / }));
	// The wire's own edit runs, and no field is open.
	await waitFor(() =>
		expect(button("Rename total").dataset.paused).toBe("true"),
	);
	await act(async () => fail());
	await settle();
	expect(screen.getByRole("dialog").textContent).toContain("Query failed.");
	fireEvent.click(button("Cancel"));
	await settle();
	expect(document.activeElement).toBe(button("Add step from stations"));
});
