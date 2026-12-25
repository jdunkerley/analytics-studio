import type { StudioSession } from "@analytics-studio/sdk";
import { EditorView } from "@codemirror/view";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { LeaveGuard } from "@/features/shell/shell";
import { button, card, settle } from "@/test/canvas";
import { openCode } from "@/test/code-session";
import { openBike, openEnso } from "@/test/real-sessions";
import { Workflow } from "./workflow";

// jsdom has no layout, which CodeMirror measures.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});

const lines = (...text: string[]) => text.join("\n");
/** What each project calls the same things. The behaviour does not differ. */
const cases = [
	[
		"Bike",
		{
			async open() {
				const { session, hold } = openBike(
					lines('stations = sample("Bike trips")', "minimum = 200"),
				);
				return { session, hold };
			},
			table: "stations",
			result: "4 rows",
			broken: "stations = ",
			changed: lines('stations = sample("Bike trips")', "minimum = 300"),
			later: lines('stations = sample("Bike trips")', "minimum = 400"),
			rename: { from: "minimum", to: "limit" },
		},
	],
	[
		"Enso",
		{
			async open() {
				const { session, server } = await openEnso();
				session.consent?.authorize();
				return { session, hold: server.hold };
			},
			table: "trips",
			result: "2 rows",
			broken: lines("trips = table", "nonsense"),
			changed: lines("trips = table", "rest = trips.drop 1"),
			later: lines("trips = table", "rest = trips.drop 0"),
			rename: { from: "rest", to: "others" },
		},
	],
] as const;

async function show(session: StudioSession) {
	const guard: { current: (() => boolean) | null } = { current: null };
	render(
		<LeaveGuard.Provider value={guard}>
			<Workflow session={session} />
		</LeaveGuard.Provider>,
	);
	fireEvent.click(button("Code"));
	const box = await screen.findByRole("textbox", { name: "Workflow source" });
	const view = EditorView.findFromDOM(box);
	if (!view) throw Error("Missing editor");
	return {
		box,
		view,
		/** Whether the user is asked before leaving, in Studio and by the browser. */
		asks: () => [
			guard.current !== null,
			!window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
		],
		text: () => view.state.doc.toString(),
		write: (insert: string) =>
			act(() =>
				view.dispatch({
					changes: { from: 0, to: view.state.doc.length, insert },
				}),
			),
	};
}
/** The first one. A reason why Code cannot be typed in can follow it. */
const status = () => screen.getAllByRole("status")[0]?.textContent;
const inspector = () =>
	screen.getByRole("complementary", { name: "Inspector" });
const canvas = () => screen.getByRole("region", { name: "Workflow" });

describe.each(cases)(
	"%s",
	(_, { open, table, result, broken, changed, later, rename }) => {
		it("says in the drawer whether Code is live, also while Code is closed", async () => {
			const { session, hold } = await open();
			const { write } = await show(session);
			expect(status()).toBe("Live");
			fireEvent.click(button("Code"));
			expect(status()).toBe("Live");
			const { release } = hold();
			write(changed);
			expect(status()).toBe("Updating…");
			await waitFor(() => expect(session.read().draft?.status).toBe("pending"));
			expect(status()).toBe("Updating…");
			await act(async () => release());
			await waitFor(() => expect(status()).toBe("Live"));
			expect(session.read().document?.source).toBe(changed);
		});
		it("keeps the last results in sight, marked stale, until Escape restores Code", async () => {
			const { session } = await open();
			const { source } = session.read().document ?? {};
			const { box, text, write } = await show(session);
			fireEvent.click(button("Inspector"));
			act(() => card(table).focus());
			expect(inspector().textContent).toContain(result);
			expect(inspector().textContent).not.toContain("Stale");
			write(broken);
			const alert = await screen.findByRole("alert");
			expect(alert.textContent).toBe(session.read().draft?.diagnostic);
			expect(status()).toBe("Stale results · Esc to restore");
			expect(canvas().dataset.stale).toBe("true");
			expect(card(table).textContent).toContain("rows · Stale");
			expect(inspector().textContent).toContain(result + " · Stale");
			expect(text()).toBe(broken);
			fireEvent.keyDown(box, { key: "Escape" });
			expect(text()).toBe(source);
			expect(status()).toBe("Live");
			expect(screen.queryByRole("alert")).toBeNull();
			expect(canvas().dataset.stale).toBe("false");
			expect(inspector().textContent).not.toContain("Stale");
		});
		it("waits for composed text to be finished before it runs anything", async () => {
			const { session } = await open();
			const submit = vi.spyOn(session.source ?? never(), "submit");
			const { box, view, text, write } = await show(session);
			const { length } = view.state.doc;
			// The editor deletes several selected lines as soon as a composition replaces them.
			act(() => view.dispatch({ selection: { anchor: 0, head: length } }));
			fireEvent.compositionStart(box);
			expect(text()).toBe("");
			await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
			expect(submit).not.toHaveBeenCalled();
			write(broken);
			await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
			expect(session.read().draft?.status).toBe("editing");
			expect(submit).not.toHaveBeenCalled();
			write(changed);
			fireEvent.compositionEnd(box);
			await waitFor(() =>
				expect(session.read().document?.source).toBe(changed),
			);
			expect(submit).toHaveBeenCalledOnce();
		});
		it("runs text that was typed while other Code ran, once it can be", async () => {
			const { session, hold } = await open();
			const { text, write } = await show(session);
			const { release } = hold();
			write(changed);
			await waitFor(() => expect(session.read().draft?.status).toBe("pending"));
			write(later);
			expect(text()).toBe(later);
			await act(async () => release());
			await waitFor(() => expect(session.read().document?.source).toBe(later));
			expect(session.read().draft).toBeUndefined();
			expect(text()).toBe(later);
		});
		it("runs the same text again if it was discarded and typed anew during its run", async () => {
			const { session, hold } = await open();
			const { box, write } = await show(session);
			const { release } = hold();
			write(changed);
			await waitFor(() => expect(session.read().draft?.status).toBe("pending"));
			fireEvent.keyDown(box, { key: "Escape" });
			write(changed);
			await act(async () => release());
			await waitFor(() =>
				expect(session.read().document?.source).toBe(changed),
			);
			expect(session.read().draft).toBeUndefined();
			expect(session.read().history.position).toBe(1);
		});
		it("does not submit refused Code again until it changes", async () => {
			const { session } = await open();
			const submit = vi.spyOn(session.source ?? never(), "submit");
			const { write } = await show(session);
			write(broken);
			await screen.findByRole("alert");
			await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
			expect(submit).toHaveBeenCalledOnce();
			write(changed);
			await waitFor(() =>
				expect(session.read().document?.source).toBe(changed),
			);
			expect(submit).toHaveBeenCalledTimes(2);
		});
		it("keeps Code as it is while a card edit runs or a field is open", async () => {
			const { session, hold } = await open();
			const { text, write } = await show(session);
			const before = text();
			fireEvent.click(button(`Rename ${rename.from}`));
			write(changed);
			expect(text()).toBe(before);
			expect(
				screen.getByText(/in the open field before changing Code/),
			).toBeTruthy();
			const name = screen.getByLabelText<HTMLInputElement>("Name");
			fireEvent.change(name, { target: { value: rename.to } });
			const { release } = hold();
			await act(async () => name.form?.requestSubmit());
			expect(session.read().pending).toBeDefined();
			expect(status()).toBe("Updating…");
			expect(canvas().dataset.stale).toBe("true");
			write(changed);
			expect(text()).toBe(before);
			await act(async () => release());
			await waitFor(() => expect(text()).toContain(rename.to + " = "));
			expect(session.read().draft).toBeUndefined();
			write(changed);
			await waitFor(() =>
				expect(session.read().document?.source).toBe(changed),
			);
		});
		it("keeps the line endings of the document on every line that stays", async () => {
			const { session } = await open();
			const { document: opened } = session.read();
			const { view } = await show(session);
			const mixed = `${opened?.source.replace("\n", "\r\n")}\n# one\r\n# two`;
			act(() => session.source?.change(mixed));
			const change = vi.spyOn(session.source ?? never(), "change");
			const end = view.state.doc.length;
			act(() => view.dispatch({ changes: { from: end, insert: "\n# three" } }));
			expect(change).toHaveBeenLastCalledWith(mixed + "\r\n# three");
			act(() => view.dispatch({ changes: { from: 0, insert: "# zero\n" } }));
			expect(change).toHaveBeenLastCalledWith(
				"# zero\r\n" + mixed + "\r\n# three",
			);
		});
	},
);
function never(): never {
	throw Error("Expected editable Code.");
}

describe("reused names", () => {
	const swapped = lines("minimum = 1", "higher = 2");
	const ambiguous = lines("higher = 1", "minimum = 2");
	async function reuse(answer: boolean) {
		const { session } = openBike(swapped);
		const confirm = vi.spyOn(window, "confirm").mockReturnValue(answer);
		onTestFinished(() => confirm.mockRestore());
		const submit = vi.spyOn(session.source ?? never(), "submit");
		const editor = await show(session);
		editor.write(ambiguous);
		await settle();
		expect(confirm.mock.calls).toEqual([
			["Reuse step names?\nminimum → higher\nhigher → minimum"],
		]);
		return { ...editor, session, submit };
	}
	it("asks once, and approves the mapping that it showed", async () => {
		const { session, submit } = await reuse(true);
		expect(session.read().document?.source).toBe(ambiguous);
		expect(submit.mock.calls).toEqual([
			[],
			[
				{
					confirmRenames: [
						{ from: "minimum", to: "higher" },
						{ from: "higher", to: "minimum" },
					],
				},
			],
		]);
	});
	it("restores Code if the user declines", async () => {
		const { session, submit, text } = await reuse(false);
		expect(session.read().document?.source).toBe(swapped);
		expect(session.read().draft).toBeUndefined();
		expect(text()).toBe(swapped);
		expect(submit).toHaveBeenCalledOnce();
	});
});

it("keeps a draft for copying when the project has moved on without this page", async () => {
	const { session, server } = await openEnso();
	session.consent?.authorize();
	const { box, text, write, asks } = await show(session);
	const { source } = session.read().document ?? {};
	server.conflict();
	write("trips = table");
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Reopen the project",
	);
	expect(text()).toBe("trips = table");
	expect(status()).toBe(
		"Project changed. Copy your draft before pressing Esc.",
	);
	expect(asks()).toEqual([true, true]);
	fireEvent.keyDown(box, { key: "Escape" });
	expect(text()).toBe(source);
	// Nothing that the user wrote is left to lose.
	expect(asks()).toEqual([false, false]);
	// This page cannot fetch the newer project, so there is only one thing left to do.
	expect(status()).toBe("Project changed");
	expect(screen.getByRole("alert").textContent).toContain("Reopen the project");
	expect(canvas().dataset.stale).toBe("true");
});
it("says how to go on when the project has caught up with a draft", async () => {
	const number = (value: string) => ({
		source: "n = " + value,
		logs: [],
		steps: [
			{
				id: "n",
				name: "n",
				expression: value,
				range: { from: 4, to: 4 + value.length },
				result: { kind: "scalar" as const, value: +value },
			},
		],
	});
	const project = await openCode(number("1"), 7, { applySource: vi.fn() });
	const { box, text, write, asks } = await show(project.session);
	write("n = 2");
	act(() => project.update(number("2"), 8));
	expect(project.session.read().draft?.status).toBe("conflict");
	expect(status()).toBe("Project changed · Esc to continue");
	expect(asks()).toEqual([false, false]);
	fireEvent.keyDown(box, { key: "Escape" });
	expect(status()).toBe("Live");
	expect(text()).toBe("n = 2");
});
it("leaves a draft in place for copying once the connection is lost", async () => {
	const { session, server } = await openEnso();
	session.consent?.authorize();
	const { box, text, write } = await show(session);
	fireEvent.click(button("Inspector"));
	expect(inspector().textContent).not.toContain("Stale");
	server.disconnect();
	write("trips = table");
	await waitFor(() => expect(status()).toBe("Disconnected"));
	expect(inspector().textContent).toContain("2 rows · Stale");
	fireEvent.keyDown(box, { key: "Escape" });
	expect(text()).toBe("trips = table");
	write("trips = 1");
	expect(text()).toBe("trips = table");
});
it("completes Code with what the project offers for the selection", async () => {
	const { session } = openBike('# note\r\nstations = sample("Bike trips")');
	const complete = vi.spyOn(session.source ?? never(), "complete");
	const { box, view } = await show(session);
	// Offsets are in the source itself, where the first line ends with two characters.
	act(() => view.dispatch({ selection: { anchor: 18 } }));
	fireEvent.keyDown(box, { key: " ", ctrlKey: true, keyCode: 32 });
	await waitFor(() =>
		expect(complete).toHaveBeenCalledWith({ from: 19, to: 19 }),
	);
	const options = await screen.findAllByRole("option");
	expect(options.map((o) => o.textContent)).toEqual([
		"Filter · from stations",
		"Sum · from stations",
	]);
});
it("shows no status where Code cannot be edited", async () => {
	const { session } = openBike();
	const read = session.read();
	const readOnly = {
		...read,
		capabilities: { ...read.capabilities, code: "read" as const },
	};
	render(<Workflow session={{ ...session, read: () => readOnly }} />);
	fireEvent.click(button("Code"));
	expect(screen.queryByRole("status")).toBeNull();
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(within(document.body).getByText(/^Code$/)).toBeTruthy();
});
