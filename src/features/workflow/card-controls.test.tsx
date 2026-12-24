import {
	canEdit,
	createStudioSession,
	type EditResult,
	type SessionState,
	StructuredGraph,
	type StudioSession,
	structuredSession,
} from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { CardArguments } from "./arguments";
import { Calls, useCalls } from "./calls";

const take = {
	key: "take",
	label: "Take",
	name: "take",
	category: "Rows",
	aliases: [],
	result: "Table",
	arguments: [{ label: "count", choices: [], literal: true }],
	defaults: [""],
};
/** A Structured graph whose state the test changes, and whose edits it holds back. */
function open() {
	const graph = StructuredGraph.create("structured");
	const core = structuredSession(graph);
	const listeners = new Set<() => void>();
	let patch: Partial<SessionState> = {};
	let state = core.read();
	let finish = () => {};
	function publish(next: Partial<SessionState>) {
		patch = next;
		state = { ...core.read(), ...patch };
		for (const listener of listeners) listener();
	}
	const session = createStudioSession({
		...core,
		read: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		discover: async () => ({ kind: "components", components: [take] }),
		async commit(edit) {
			const result: EditResult = await graph.commitGraphEdit(edit);
			publish({});
			// The confirmed graph is shown. The answer comes later.
			await new Promise<void>((done) => {
				finish = done;
			});
			return result;
		},
	});
	return { session, publish, finish: () => finish() };
}
function Card({ session, id }: { session: StudioSession; id: string }) {
	const calls = useCalls([], session, false, () => {});
	return (
		<Calls.Provider value={calls}>
			<CardArguments id={id} />
		</Calls.Provider>
	);
}
async function show() {
	const project = open();
	const { session } = project;
	const choice = { ...take, component: take, validate: () => undefined };
	const id = await session.calls.start({ ...choice, id: "take" });
	render(<Card session={session} id={id} />);
	return {
		...project,
		discard: () =>
			screen.getByRole<HTMLButtonElement>("button", { name: "Discard take" }),
		controls: () =>
			[
				screen.getByLabelText<HTMLInputElement>("count"),
				screen.getByLabelText<HTMLInputElement>("Name for take"),
				screen.getByRole<HTMLButtonElement>("button", { name: /^Discard/ }),
			].map((control) => control.disabled),
		waiting: () =>
			session
				.read()
				.calls.drafts.map((c) => c.id)
				.includes(id),
	};
}
it.each<[string, Partial<SessionState>]>([
	["the connection is lost", { connection: "lost" }],
	["another edit runs", { pending: { kind: "edit" } }],
	["undo runs", { pending: { kind: "history" } }],
	[
		"Code is a draft",
		{ draft: { source: "", baseRevision: 0, status: "editing" } },
	],
	[
		"Code is broken",
		{ draft: { source: "", baseRevision: 0, status: "invalid" } },
	],
])("disables every control of a waiting call while %s", async (_, blocked) => {
	const { session, publish, controls, discard, waiting } = await show();
	expect(controls()).toEqual([false, false, false]);
	act(() => publish(blocked));
	expect(canEdit(session.read())).toBe(false);
	expect(controls()).toEqual([true, true, true]);
	act(() => publish({}));
	expect(canEdit(session.read())).toBe(true);
	expect(controls()).toEqual([false, false, false]);
	// Enabled means that it works.
	fireEvent.click(discard());
	expect(waiting()).toBe(false);
});
it("disables them until a confirmed call has its answer, although its graph is shown", async () => {
	const { session, finish, controls, discard, waiting } = await show();
	const number = { ...take, key: "number", defaults: ["1"] };
	let started: Promise<string> | undefined;
	await act(async () => {
		started = session.calls.start({
			...number,
			id: "number",
			name: "limit",
			component: number,
			validate: () => undefined,
		});
		await vi.waitFor(() => expect(session.read().graph.nodes).toHaveLength(1));
	});
	expect(canEdit(session.read())).toBe(true);
	expect(session.read().calls.pending).toBeDefined();
	expect(controls()).toEqual([true, true, true]);
	await act(async () => {
		finish();
		await started;
	});
	expect(controls()).toEqual([false, false, false]);
	fireEvent.click(discard());
	expect(waiting()).toBe(false);
});
it("keeps the open name of a waiting call through a window switch", async () => {
	const { session } = await show();
	const name = screen.getByLabelText<HTMLInputElement>("Name for take");
	const named = () => session.read().calls.drafts[0]?.name;
	act(() => name.focus());
	fireEvent.change(name, { target: { value: "first" } });
	const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
	onTestFinished(() => focused.mockRestore());
	fireEvent.blur(name);
	focused.mockReturnValue(true);
	expect(named()).toBe("take");
	expect(name.value).toBe("first");
	await act(async () => name.blur());
	expect(named()).toBe("first");
});
