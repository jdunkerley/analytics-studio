import type { StudioSession } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { EditSlot, LeaveGuard } from "@/features/shell/shell";
import { button, card, settle } from "@/test/canvas";
import { openBike, openEnso, openStructured } from "@/test/real-sessions";
import { viewSession } from "@/test/remote-session";
import { Workflow } from "./workflow";

// jsdom has no layout, which CodeMirror measures.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});

/** What each project calls the same things. The behaviour does not differ. */
const cases = [
	[
		"Bike",
		{
			open: async () => openBike().session,
			rename: { card: "minimum", taken: "busy" },
			value: { card: "minimum", field: /^Value$/, refused: "-1" },
			broken: "minimum = ",
		},
	],
	[
		"Structured",
		{
			open: async () => (await openStructured()).session,
			rename: { card: "limit", taken: "table" },
			value: { card: "limit", field: /^value$/, refused: "-0" },
			broken: undefined,
		},
	],
	[
		"Enso",
		{
			open: async () => {
				const { session } = await openEnso();
				session.consent?.authorize();
				return session;
			},
			rename: { card: "rest", taken: "trips" },
			value: { card: "rest", field: /range/, refused: "no_such_name" },
			broken: "trips = table\nnonsense",
		},
	],
] as const;

const cardQuestion = "Discard the unsaved card edit and switch projects?";
const codeQuestion = "Discard unsaved changes in Code and switch projects?";
function show(session: StudioSession) {
	const guard: ComponentProps<typeof LeaveGuard.Provider>["value"] & object = {
		current: null,
	};
	const confirm = vi.spyOn(window, "confirm");
	confirm.mockClear();
	onTestFinished(() => confirm.mockRestore());
	const { rerender, unmount } = render(
		<LeaveGuard.Provider value={guard}>
			<Workflow session={session} />
		</LeaveGuard.Provider>,
	);
	return {
		guard,
		unmount,
		/** Try to leave, with this answer to any question. Gives the questions and the result. */
		leave(answer: boolean) {
			confirm.mockClear();
			confirm.mockReturnValue(answer);
			let left: boolean | "busy" = true;
			act(() => {
				left = guard.current?.() ?? true;
			});
			return { asked: confirm.mock.calls.map(([text]) => text), left };
		},
		/** Another project covers this one. */
		cover: () =>
			rerender(
				<LeaveGuard.Provider value={null}>
					<Workflow session={session} />
				</LeaveGuard.Provider>,
			),
	};
}
/** Whether the browser would warn before the page goes. */
const warns = () =>
	!window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

describe.each(cases)("%s", (_, { open, rename, value, broken }) => {
	const field = () =>
		within(card(value.card)).getByLabelText<HTMLInputElement>(value.field, {
			selector: "input",
		});
	async function refuseName() {
		fireEvent.click(button(`Rename ${rename.card}`));
		const name = screen.getByLabelText<HTMLInputElement>("Name");
		fireEvent.change(name, { target: { value: rename.taken } });
		await act(async () => name.form?.requestSubmit());
		await settle();
		expect(screen.getByRole("alert")).toBeTruthy();
	}
	it("asks nothing while everything is confirmed", async () => {
		const { leave } = show(await open());
		expect(leave(false)).toEqual({ asked: [], left: true });
		expect(warns()).toBe(false);
	});
	it("asks once about a refused name, and keeps or discards its text", async () => {
		const session = await open();
		const { leave } = show(session);
		await refuseName();
		expect(warns()).toBe(true);
		expect(leave(false)).toEqual({ asked: [cardQuestion], left: false });
		expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
			rename.taken,
		);
		expect(leave(true)).toEqual({ asked: [cardQuestion], left: true });
		expect(screen.queryByLabelText("Name")).toBeNull();
		expect(button(`Rename ${rename.card}`).disabled).toBe(false);
		expect(leave(true)).toEqual({ asked: [], left: true });
		expect(warns()).toBe(false);
	});
	it("asks once about a refused value, and discards it for good", async () => {
		const session = await open();
		const { leave } = show(session);
		const before = field().value;
		fireEvent.change(field(), { target: { value: value.refused } });
		fireEvent.keyDown(field(), { key: "Enter" });
		fireEvent.blur(field());
		await settle();
		expect(session.read().calls.drafts).toHaveLength(1);
		expect(leave(false)).toEqual({ asked: [cardQuestion], left: false });
		expect(field().value).toBe(value.refused);
		expect(leave(true)).toEqual({ asked: [cardQuestion], left: true });
		expect(field().value).toBe(before);
		expect(session.read().calls).toMatchObject({ drafts: [], removed: [] });
		expect(session.read().history.canRedo).toBe(false);
	});
	it("asks once about text that was typed and not submitted", async () => {
		const { leave } = show(await open());
		const before = field().value;
		fireEvent.change(field(), { target: { value: "7" } });
		expect(leave(false)).toEqual({ asked: [cardQuestion], left: false });
		expect(field().value).toBe("7");
		expect(leave(true)).toEqual({ asked: [cardQuestion], left: true });
		expect(field().value).toBe(before);
	});
	it.runIf(broken)(
		"asks once about a Code draft, and restores Code",
		async () => {
			const session = await open();
			const { leave } = show(session);
			const { source } = session.read().document ?? {};
			act(() => session.source?.change(broken ?? ""));
			await act(async () => void (await session.source?.submit()));
			await settle();
			expect(session.read().draft?.status).toBe("invalid");
			expect(leave(false)).toEqual({ asked: [codeQuestion], left: false });
			expect(session.read().draft?.source).toBe(broken);
			expect(leave(true)).toEqual({ asked: [codeQuestion], left: true });
			expect(session.read().draft).toBeUndefined();
			expect(session.read().document?.source).toBe(source);
			expect(warns()).toBe(false);
		},
	);
	it.runIf(broken)(
		"names both in one question if a card and Code are unfinished",
		async () => {
			const session = await open();
			const { leave } = show(session);
			await refuseName();
			act(() => session.source?.change(broken ?? ""));
			expect(leave(true)).toEqual({
				asked: [
					"Discard the unsaved card edit and unsaved changes in Code and switch projects?",
				],
				left: true,
			});
			expect(session.read().draft).toBeUndefined();
			expect(screen.queryByLabelText("Name")).toBeNull();
		},
	);
	it("has no say and no place in the menus while another project covers it", async () => {
		const session = await open();
		const slot = document.body.appendChild(document.createElement("div"));
		onTestFinished(() => slot.remove());
		const view = (shown: boolean) => (
			<EditSlot.Provider value={shown ? slot : null}>
				<Workflow session={session} />
			</EditSlot.Provider>
		);
		const { rerender } = render(view(true));
		const { getByRole } = within(slot);
		expect(getByRole("button", { name: "Undo" })).toBeTruthy();
		rerender(view(false));
		expect(document.querySelector("[data-history]")).toBeNull();
	});
});
it("says in Edit that a project is read-only", () => {
	const session = viewSession({ source: "", logs: [], steps: [] });
	const slot = document.body.appendChild(document.createElement("div"));
	onTestFinished(() => slot.remove());
	const view = (value: HTMLDivElement | null) => (
		<EditSlot.Provider value={value}>
			<Workflow session={session} />
		</EditSlot.Provider>
	);
	const { rerender } = render(view(slot));
	expect(slot.textContent).toBe("Read-only workflow");
	rerender(view(null));
	expect(screen.queryByText("Read-only workflow")).toBeNull();
});
it("asks once about an open condition, and keeps or removes it", async () => {
	const { session, server } = await openEnso();
	session.consent?.authorize();
	const count = { value: "0", label: "<Number Value>", parameters: [] };
	server.offer([
		{
			name: "range",
			editor: {
				kind: "single",
				choices: [
					{
						value: "..First",
						label: "First",
						parameters: [
							{ name: "count", editor: { kind: "single", choices: [count] } },
						],
					},
				],
			},
		},
	]);
	const { leave } = show(session);
	await act(async () => fireEvent.click(button("Load choices for rest")));
	const condition = () =>
		screen.findByLabelText<HTMLSelectElement>("range condition");
	fireEvent.change(await condition(), { target: { value: "..First" } });
	fireEvent.change(screen.getByLabelText("range count"), {
		target: { value: "2" },
	});
	expect(button("Cancel range")).toBeTruthy();
	expect(leave(false)).toEqual({ asked: [cardQuestion], left: false });
	expect((await condition()).value).toBe("..First");
	expect(screen.getByLabelText<HTMLInputElement>("range count").value).toBe(
		"2",
	);
	expect(leave(true)).toEqual({ asked: [cardQuestion], left: true });
	expect(screen.queryByRole("button", { name: "Cancel range" })).toBeNull();
	expect(screen.queryByLabelText("range count")).toBeNull();
	expect(server.sent("commit")).toEqual([]);
	expect(leave(true)).toEqual({ asked: [], left: true });
});
it("asks nothing for work that has gone with its canvas", () => {
	const { guard, unmount } = show(openBike().session);
	expect(guard.current).toBeNull();
	fireEvent.click(button("Rename minimum"));
	expect(guard.current).not.toBeNull();
	unmount();
	expect(guard.current).toBeNull();
	expect(warns()).toBe(false);
});
it("does not leave while an edit runs", async () => {
	const { session, hold } = openBike();
	const { leave, cover, guard } = show(session);
	const { release } = hold();
	fireEvent.click(button("Rename minimum"));
	const name = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(name, { target: { value: "limit" } });
	await act(async () => name.form?.requestSubmit());
	expect(leave(true)).toEqual({ asked: [], left: "busy" });
	await act(async () => release());
	await settle();
	expect(leave(false)).toEqual({ asked: [], left: true });
	fireEvent.click(button("Rename limit"));
	expect(guard.current).not.toBeNull();
	cover();
	expect(guard.current).toBeNull();
});
