import type { ArgumentControl, EditResult } from "@analytics-studio/sdk";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Canvas } from "@/test/canvas";
import { type Remote, RemoteStudio } from "@/test/remote-session";

type Parameter = {
	readonly label: string;
	readonly choices?: string[];
	readonly portId?: string;
};
const labels = ["first", "second", "third"];
/** A card with these arguments, each with a text field. */
const project = (
	revision: number,
	parameters: readonly Parameter[],
	defaults: readonly string[],
): Remote["graph"] => ({
	graphId: "g",
	revision,
	capabilities: { source: true, execution: true, history: false },
	nodes: [
		{
			id: "b",
			name: "source",
			inputs: [],
			outputs: [{ id: "out", type: "Table" }],
		},
		{
			id: "a",
			name: "call",
			inputs: [
				{
					id: "self",
					role: "primary",
					required: true,
					type: "Table",
					binding: {
						kind: "connection",
						source: { nodeId: "b", portId: "out" },
					},
				},
			],
			outputs: [{ id: "out", type: "Table" }],
			parameters: {
				key: "call",
				name: "call",
				label: "Call",
				result: "Table",
				category: "",
				aliases: [],
				arguments: parameters.map((p) => ({
					choices: [],
					literal: true,
					...p,
				})),
				defaults,
			},
		},
	],
});
const all = labels.map((label) => ({ label }));
/** Let everything run that is due at the next frame. */
const frame = () =>
	act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
const control = (name: string) => screen.getByLabelText(name);

/** Show the card, change its second argument and leave that field with `go`. The edit runs
 * until `answer`, which shows `next` first if the edit went through. */
async function leave(
	go: (user: ReturnType<typeof userEvent.setup>) => Promise<void>,
	parameters: readonly Parameter[] = all,
	controls?: () => Promise<readonly ArgumentControl[]>,
) {
	const user = userEvent.setup();
	let answer!: (result: EditResult) => void;
	const commit = vi.fn(
		() =>
			new Promise<EditResult>((resolve) => {
				answer = resolve;
			}),
	);
	const remote: Remote = {
		graph: project(1, parameters, ["one", "two", "three"]),
		discovery: {
			discover: async () => ({ kind: "components", components: [] }),
			...(controls && {
				automaticControls: true,
				controls: async () => ({
					kind: "controls",
					arguments: await controls(),
				}),
			}),
		},
		writer: {
			previewGraphEdit: () => ({
				status: "ready",
				description: "Edit",
				affected: ["a"],
			}),
			commitGraphEdit: commit,
		},
	};
	const view = (shown: Remote) => (
		<>
			<RemoteStudio remote={shown}>
				{(session) => <Canvas session={session} />}
			</RemoteStudio>
			<button type="button">Elsewhere</button>
		</>
	);
	const { rerender } = render(view(remote));
	return {
		user,
		commit,
		async start() {
			const second = control("second");
			await user.clear(second);
			await user.type(second, "changed");
			await go(user);
			expect(commit).toHaveBeenCalledOnce();
			// A browser never gives the focus to a control that the edit has just disabled.
			// jsdom takes it away again at the next frame, so wait for that.
			await waitFor(() => expect(document.activeElement).toBe(document.body));
			// Without the focus, its text was never selected either.
			for (const field of document.querySelectorAll("input"))
				field.setSelectionRange(0, 0);
		},
		async finish(next = parameters) {
			rerender(
				view({
					...remote,
					graph: project(2, next, ["one", "changed", "three"]),
				}),
			);
			await act(async () =>
				answer({
					status: "committed",
					description: "Edit",
					affected: ["a"],
					revision: 2,
				}),
			);
			await frame();
		},
		async refuse() {
			await act(async () => answer({ status: "rejected", message: "No." }));
			await frame();
		},
	};
}
const selection = () => {
	const field = document.activeElement as HTMLInputElement;
	return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
};

it.each([
	["Tab", false, "third", "three"],
	["Shift+Tab", true, "first", "one"],
])(
	"%s takes the focus to the next field once the edit has ended",
	async (_, shift, name, text) => {
		const { user, commit, start, finish } = await leave((u) =>
			u.tab({ shift }),
		);
		await start();
		// Nothing takes keys while the edit runs.
		await user.keyboard("lost");
		await finish();
		expect(document.activeElement).toBe(control(name));
		expect(control(name)).toHaveProperty("value", text);
		// As after any Tab, typing replaces the text.
		expect(selection()).toBe(text);
		await user.keyboard("typed");
		expect(control(name)).toHaveProperty("value", "typed");
		expect(commit).toHaveBeenCalledOnce();
	},
);
it("a click on another field takes the focus there and selects nothing", async () => {
	const { start, finish } = await leave((u) => u.click(control("first")));
	await start();
	await finish();
	expect(document.activeElement).toBe(control("first"));
	expect(selection()).toBe("");
});
it("a refused edit does not call the user back to its field", async () => {
	const { start, refuse } = await leave((u) => u.tab());
	await start();
	await refuse();
	expect(screen.getByRole("alert").textContent).toBe("No.");
	expect(control("second")).toHaveProperty("value", "changed");
	expect(document.activeElement).toBe(control("third"));
});
it("does not take the focus from where the user went while the edit ran", async () => {
	const { start, finish } = await leave((u) => u.tab());
	await start();
	act(() => screen.getByText("Elsewhere").focus());
	await finish();
	expect(document.activeElement).toBe(screen.getByText("Elsewhere"));
});
it("does not bring the focus back after a click on nothing while the edit ran", async () => {
	const { user, start, finish } = await leave((u) => u.tab());
	await start();
	await user.click(document.body);
	await finish();
	expect(document.activeElement).toBe(document.body);
});
it("finds the argument again if the edit gave it another control", async () => {
	const { start, finish } = await leave((u) => u.tab());
	await start();
	await finish([
		{ label: "first" },
		{ label: "second" },
		{ label: "third", choices: ["three"] },
	]);
	expect(document.activeElement).toBe(
		screen.getByRole("combobox", { name: "third" }),
	);
});
it("leaves the focus alone if the edit removed the argument", async () => {
	const { start, finish } = await leave((u) => u.tab());
	await start();
	await finish([{ label: "first" }, { label: "second" }]);
	expect(document.activeElement).toBe(document.body);
});
it("leaves the focus alone if another argument took the place of a removed one", async () => {
	const { start, finish } = await leave((u) => u.tab({ shift: true }));
	await start();
	await finish([{ label: "second" }, { label: "third" }]);
	expect(document.activeElement).toBe(document.body);
});
it("finds the argument again by its label if its port has another id by now", async () => {
	const { start, finish } = await leave(
		(u) => u.tab({ shift: true }),
		[{ label: "first", portId: "#1" }, { label: "second" }, { label: "third" }],
	);
	await start();
	await finish([
		{ label: "first", portId: "#2", choices: ["one"] },
		{ label: "second" },
		{ label: "third" },
	]);
	expect(document.activeElement).toBe(
		screen.getByRole("combobox", { name: "first" }),
	);
});
it("leaves the port of an argument's row to be read as the wires read it", async () => {
	await leave(
		(u) => u.tab(),
		[{ label: "first", portId: "#1" }, { label: "second" }, { label: "third" }],
	);
	const row = control("first").closest<HTMLElement>("[data-input]");
	// As in `outputs.tsx`, which takes `data-argument` before `data-input` for the port.
	expect(row?.dataset.argument ?? row?.dataset.input).toBe("#1");
});
it("waits for live choices that the edit made out of date", async () => {
	let load: () => void = () => {};
	const controls = vi.fn(async (): Promise<readonly ArgumentControl[]> => {
		if (controls.mock.calls.length > 1)
			await new Promise<void>((resolve) => {
				load = resolve;
			});
		const choices = [{ label: "One", value: "one", parameters: [] }];
		return [{ name: "first", editor: { kind: "single", choices } }];
	});
	const { user, start, finish } = await leave(
		// The live choices show `first` as a selector only.
		(u) => u.tab({ shift: true }),
		all,
		controls,
	);
	await user.click(screen.getByLabelText("Load choices for call"));
	const selector = () => screen.getByRole("combobox", { name: "first" });
	await waitFor(selector);
	await start();
	await finish();
	expect(controls).toHaveBeenCalledTimes(2);
	await act(async () => load());
	await frame();
	expect(document.activeElement).toBe(selector());
});
