import type { SourceDraft } from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { LeaveGuard } from "@/features/shell/shell";
import { RemoteStudio } from "@/test/remote-session";
import { Workflow } from "./workflow";
import { WorkflowCanvas } from "./workflow-canvas";

function fixture(expression = "table.take 2") {
	const writer = {
		previewGraphEdit: vi.fn(() => ({
			status: "ready" as const,
			description: "Change",
			affected: ["a"],
		})),
		commitGraphEdit: vi.fn(async () => ({
			status: "committed" as const,
			description: "Change",
			affected: ["a"],
			revision: 3,
		})),
	};
	const changed = vi.fn();
	const source = {
		id: "a",
		name: "trips",
		expression,
		result: { kind: "scalar" as const, value: 2 },
	};
	const downstream = {
		id: "b",
		name: "count",
		expression: "trips.row_count",
		member: { argument: "self", call: "row_count" },
		bindings: [{ argument: "self", stepId: "a", kind: "table" as const }],
		result: { kind: "scalar" as const, value: 2 },
	};
	const remote = {
		graph: {
			graphId: "g",
			revision: 2,
			capabilities: {
				source: true,
				history: true,
				execution: true,
				createSource: true,
				editSource: true,
				rename: true,
				setExpression: true,
			},
			nodes: [
				{
					id: "a",
					name: "trips",
					inputs: [],
					outputs: [{ id: "out", type: "Table" }],
				},
			],
		},
		writer,
		changed,
		discovery: {
			discover: async () => ({ kind: "components" as const, components: [] }),
		},
		history: { canUndo: true, canRedo: false, undo: vi.fn(), redo: vi.fn() },
	};
	return { source, downstream, remote, writer, changed };
}
function setup(expression?: string) {
	const { source, downstream, remote, writer, changed } = fixture(expression);
	const view = (lost = false, revision = 2, draft?: SourceDraft) => (
		<RemoteStudio
			lost={lost}
			remote={{ ...remote, graph: { ...remote.graph, revision }, draft }}
		>
			{(session) => (
				<WorkflowCanvas
					session={session}
					nodes={[
						{ ...source, source, kind: "scalar" },
						{ ...downstream, source: downstream, kind: "scalar" },
					]}
					addTrigger={createRef()}
				/>
			)}
		</RemoteStudio>
	);
	const { rerender } = render(view());
	return { writer, changed, view, rerender };
}
function button(name: string) {
	return screen.getByRole("button", { name }) as HTMLButtonElement;
}
it("guards a disconnected write until it settles, then permits discarding the draft", async () => {
	const { remote, writer, source } = fixture();
	let fail!: (error: Error) => void;
	writer.commitGraphEdit.mockImplementationOnce(
		() =>
			new Promise((_, reject) => {
				fail = reject;
			}),
	);
	const guard: { current: (() => boolean) | null } = { current: null };
	const confirm = vi
		.spyOn(window, "confirm")
		.mockReturnValueOnce(false)
		.mockReturnValue(true);
	const document = {
		steps: [source],
		source: "trips = table.take 2",
		logs: [],
	};
	const view = (lost: boolean) => (
		<LeaveGuard.Provider value={guard}>
			<RemoteStudio lost={lost} remote={{ ...remote, document }}>
				{(session) => <Workflow session={session} />}
			</RemoteStudio>
		</LeaveGuard.Provider>
	);
	/** Whether the user can leave. Agreeing to that discards the draft. */
	const leave = () => {
		let left: boolean | "busy" | undefined;
		act(() => {
			left = guard.current?.();
		});
		return left;
	};
	try {
		const ui = render(view(false));
		fireEvent.click(button("Change expression for trips"));
		const draft = screen.getByLabelText("Expression");
		fireEvent.change(draft, { target: { value: "table.take 7" } });
		expect(leave()).toBe(false);
		expect(screen.getByLabelText("Expression")).toBe(draft);
		expect(leave()).toBe(true);
		expect(screen.queryByLabelText("Expression")).toBeNull();
		expect(writer.commitGraphEdit).not.toHaveBeenCalled();
		confirm.mockClear().mockReturnValueOnce(false);
		fireEvent.click(button("Rename trips"));
		const input = screen.getByLabelText("Name") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "rides" } });
		expect(writer.commitGraphEdit).not.toHaveBeenCalled();
		expect(leave()).toBe(false);
		confirm.mockClear().mockReturnValueOnce(false);
		if (!input.form) throw Error("Missing form");
		fireEvent.submit(input.form);
		ui.rerender(view(true));
		expect(leave()).toBe("busy");
		expect(confirm).not.toHaveBeenCalled();
		fail(Error("Connection lost"));
		await screen.findByText("Connection lost");
		fireEvent.blur(input);
		expect(screen.getByText("Connection lost")).toBeTruthy();
		expect(writer.commitGraphEdit).toHaveBeenCalledOnce();
		expect(leave()).toBe(false);
		expect(input.value).toBe("rides");
		expect(leave()).toBe(true);
		expect(confirm).toHaveBeenCalledWith(
			expect.stringContaining("unsaved card edit"),
		);
	} finally {
		confirm.mockRestore();
	}
});
it("traces a member port back to its producer", () => {
	setup();
	fireEvent.click(button("Trace count self to trips"));
	expect(document.activeElement).toBe(
		screen.getByRole("article", { name: "trips" }),
	);
});
it("does not execute an unchanged expression on blur", () => {
	const { writer } = setup();
	fireEvent.click(button("Change expression for count"));
	const input = screen.getByLabelText("Expression");
	expect(screen.getByDisplayValue("trips.row_count")).toBe(input);
	fireEvent.blur(input);
	expect(writer.commitGraphEdit).not.toHaveBeenCalled();
	expect(screen.queryByLabelText("Expression")).toBeNull();
});
it("keeps multiline expressions out of single-line fields", () => {
	setup("table\n    .take 2");
	expect(
		screen.queryByRole("button", { name: "Change expression for trips" }),
	).toBeNull();
	expect(screen.getByText("Edit multiline expressions in Code.")).toBeDefined();
});
it("offers source discovery and locks remote writes during Code drafts", () => {
	const { view, rerender } = setup();
	expect(button("Add source").disabled).toBe(false);
	rerender(view(false, 2, { source: "", baseRevision: 2, status: "editing" }));
	for (const name of ["Add source", "Add step from trips", "Undo"])
		expect(button(name).disabled).toBe(true);
});

it.each([
	["Rename trips", "Name", "rides", { kind: "rename", name: "rides" }],
	[
		"Change expression for trips",
		"Expression",
		"table.take 3",
		{ kind: "setExpression", expression: "table.take 3" },
	],
] as const)(
	"previews and commits %s once",
	async (trigger, label, value, command) => {
		const { writer, changed } = setup();
		fireEvent.click(button(trigger));
		const input = screen.getByLabelText(label) as HTMLInputElement;
		expect(input).toBe(document.activeElement);
		expect(button("Undo").disabled).toBe(true);
		expect(button("Add source").disabled).toBe(true);
		fireEvent.change(input, { target: { value } });
		expect(writer.commitGraphEdit).not.toHaveBeenCalled();
		if (!input.form) throw Error("Missing form");
		fireEvent.submit(input.form);
		const edit = {
			graphId: "g",
			baseRevision: 2,
			commands: [{ nodeId: "a", ...command }],
		};
		expect(writer.previewGraphEdit).toHaveBeenCalledWith(edit);
		expect(writer.commitGraphEdit).toHaveBeenCalledWith(edit);
		expect(input.disabled).toBe(true);
		await waitFor(() => expect(changed).toHaveBeenCalledOnce());
		expect(writer.commitGraphEdit).toHaveBeenCalledOnce();
		expect(screen.queryByLabelText(label)).toBeNull();
	},
);

it("sends refused text again on Enter but not on blur, and changed text on both", async () => {
	const { writer, changed } = setup();
	writer.commitGraphEdit
		.mockRejectedValueOnce(Error("Rejected"))
		.mockRejectedValueOnce(Error("Again"));
	fireEvent.click(button("Change expression for trips"));
	const input = screen.getByLabelText("Expression") as HTMLInputElement;
	if (!input.form) throw Error("Missing form");
	fireEvent.change(input, { target: { value: "table.take 9" } });
	fireEvent.submit(input.form);
	expect((await screen.findByRole("alert")).textContent).toBe("Rejected");
	fireEvent.blur(input);
	expect(writer.commitGraphEdit).toHaveBeenCalledOnce();
	fireEvent.submit(input.form);
	await screen.findByText("Again");
	fireEvent.blur(input);
	expect(writer.commitGraphEdit).toHaveBeenCalledTimes(2);
	fireEvent.change(input, { target: { value: "table.take 3" } });
	fireEvent.blur(input);
	await waitFor(() => expect(changed).toHaveBeenCalledOnce());
	expect(writer.commitGraphEdit).toHaveBeenCalledTimes(3);
});

it("keeps a rejected name focused and blocks stale or disconnected retries", async () => {
	const { writer, changed, view, rerender } = setup();
	writer.commitGraphEdit.mockRejectedValueOnce(Error("Name in use"));
	fireEvent.click(button("Rename trips"));
	const input = screen.getByLabelText("Name") as HTMLInputElement;
	fireEvent.change(input, { target: { value: "rides" } });
	if (!input.form) throw Error("Missing form");
	input.blur();
	expect((await screen.findByRole("alert")).textContent).toBe("Name in use");
	// The field waits a frame, in case the user has chosen another control.
	await waitFor(() =>
		expect(screen.getByDisplayValue("rides")).toBe(document.activeElement),
	);
	rerender(view(false, 3));
	fireEvent.submit(input.form);
	expect(screen.getByRole("alert").textContent).toContain("Workflow changed");
	rerender(view(true));
	fireEvent.submit(input.form);
	expect(writer.commitGraphEdit).toHaveBeenCalledOnce();
	expect(changed).not.toHaveBeenCalled();
	fireEvent.keyDown(input, { key: "Escape" });
	expect(screen.queryByLabelText("Name")).toBeNull();
	expect(button("Rename trips").disabled).toBe(true);
});

async function placeZip() {
	const { source, remote, writer } = fixture();
	let options = ["trips"];
	const discover = async () => ({
		kind: "components" as const,
		components: [
			{
				name: "zip",
				key: "zip",
				category: "Table",
				result: "Table",
				label: "zip",
				aliases: [],
				arguments: [
					{ label: "right", editor: "feed" as const, choices: options },
					{
						label: "prefix",
						optional: true,
						editor: "text" as const,
						choices: [],
					},
				],
				defaults: ["", ""],
			},
		],
	});
	const view = (revision: number) => (
		<RemoteStudio
			remote={{
				...remote,
				graph: { ...remote.graph, revision },
				history: { ...remote.history, historyPosition: revision },
				discovery: { discover },
			}}
		>
			{(session) => (
				<WorkflowCanvas
					session={session}
					nodes={[{ ...source, source, kind: "table" }]}
					addTrigger={createRef()}
				/>
			)}
		</RemoteStudio>
	);
	const { rerender } = render(view(2));
	for (const d of document.querySelectorAll("dialog")) {
		d.showModal = () => {
			d.open = true;
		};
		d.close = () => {
			d.open = false;
			fireEvent(d, new Event("close"));
		};
	}
	fireEvent.click(button("Add step from trips"));
	fireEvent.click(
		await screen.findByRole("button", { name: /^zip .*from trips/ }),
	);
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(screen.getByRole("article", { name: "zip" })).toBeTruthy();
	expect(button("Trace zip self to trips").dataset.receiver).toBe("true");
	expect(writer.commitGraphEdit).not.toHaveBeenCalled();
	return {
		writer,
		history: remote.history,
		advance: () => {
			options = ["trips", "later"];
			rerender(view(3));
		},
	};
}
it("locks draft removal and inputs until confirmed Undo settles", async () => {
	const { history, advance, writer } = await placeZip();
	let release!: () => void;
	history.undo.mockReturnValue(
		new Promise<void>((resolve) => {
			release = resolve;
		}),
	);
	advance();
	await screen.findByRole("option", { name: "later" });
	fireEvent.click(button("Undo"));
	expect(history.undo).toHaveBeenCalledOnce();
	const right = screen.getByRole("combobox", {
		name: "right",
	}) as HTMLSelectElement;
	expect(right.disabled).toBe(true);
	expect(button("Discard zip").disabled).toBe(true);
	const zip = screen.getByRole("article", { name: "zip" });
	fireEvent.focus(zip);
	fireEvent.keyDown(zip, { key: "Delete" });
	expect(zip.isConnected).toBe(true);
	expect(screen.queryByRole("button", { name: "Delete zip" })).toBeNull();
	release();
	await waitFor(() => expect(right.disabled).toBe(false));
	expect(button("Discard zip").disabled).toBe(false);
	fireEvent.click(button("Delete zip"));
	expect(zip.isConnected).toBe(false);
	expect(writer.commitGraphEdit).not.toHaveBeenCalled();
});
it("places zip immediately and waits for right on the card", async () => {
	const { writer, advance } = await placeZip();
	const zip = screen.getByRole("article", { name: "zip" });
	fireEvent.focus(zip);
	fireEvent.keyDown(zip, { key: "Delete" });
	expect(screen.queryByRole("article", { name: "zip" })).toBeNull();
	fireEvent.click(button("Redo"));
	expect(button("Trace zip self to trips")).toBeTruthy();
	fireEvent.click(button("Add argument to zip"));
	fireEvent.click(button("prefix"));
	const initial = screen.getByRole("textbox", { name: "prefix" });
	fireEvent.keyDown(initial, { key: "Escape" });
	expect(screen.queryByLabelText("prefix")).toBeNull();
	expect(document.activeElement).toBe(button("Add argument to zip"));
	fireEvent.click(button("Add argument to zip"));
	fireEvent.click(button("prefix"));
	const prefix = screen.getByRole("textbox", { name: "prefix" });
	fireEvent.change(prefix, { target: { value: "Other " } });
	fireEvent.blur(prefix);
	expect(writer.commitGraphEdit).not.toHaveBeenCalled();
	advance();
	await screen.findByRole("option", { name: "later" });
	fireEvent.change(screen.getByRole("combobox", { name: "right" }), {
		target: { value: "trips" },
	});
	await waitFor(() =>
		expect(writer.commitGraphEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				commands: [
					expect.objectContaining({
						name: "zip",
						values: ["trips", JSON.stringify("Other ")],
					}),
				],
			}),
		),
	);
});

it("keeps optional controls on multiline cards without flattening block text", async () => {
	const code = '"""\n    first\n    second';
	const { remote, source, writer } = fixture("Table.new " + code);
	const parameters = {
		key: "new",
		name: "new",
		label: "new",
		aliases: [],
		category: "Table",
		result: "Table",
		arguments: [
			{ label: "columns", editor: "expression" as const, choices: [] },
			{ label: "prefix", editor: "text" as const, optional: true, choices: [] },
		],
		defaults: [code, ""],
	};
	render(
		<RemoteStudio
			remote={{
				...remote,
				graph: {
					...remote.graph,
					nodes: remote.graph.nodes.map((n) => ({ ...n, parameters })),
				},
			}}
		>
			{(session) => (
				<WorkflowCanvas
					session={session}
					nodes={[{ ...source, source, kind: "table" }]}
					addTrigger={createRef()}
				/>
			)}
		</RemoteStudio>,
	);
	expect(screen.queryByLabelText("columns")).toBeNull();
	fireEvent.click(button("Add argument to trips"));
	fireEvent.click(button("prefix"));
	const input = screen.getByLabelText("prefix");
	fireEvent.change(input, { target: { value: "test" } });
	fireEvent.blur(input);
	await waitFor(() =>
		expect(writer.commitGraphEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				commands: [
					expect.objectContaining({
						kind: "configure",
						values: [code, '"test"'],
					}),
				],
			}),
		),
	);
});

it("handles Escape on False and on Remove for an optional password", async () => {
	const code = '"""\n    first\n    second';
	const { remote, source, writer } = fixture("Table.new " + code);
	const parameters = {
		key: "new",
		name: "new",
		label: "new",
		aliases: [],
		category: "Table",
		result: "Table",
		arguments: [
			{ label: "columns", editor: "expression" as const, choices: [] },
			{
				label: "flag",
				widget: "boolean" as const,
				optional: true,
				choices: [],
			},
			{
				label: "password",
				widget: "password" as const,
				optional: true,
				choices: [],
			},
		],
		defaults: [code, "", ""],
	};
	render(
		<RemoteStudio
			remote={{
				...remote,
				graph: {
					...remote.graph,
					nodes: remote.graph.nodes.map((n) => ({ ...n, parameters })),
				},
			}}
		>
			{(session) => (
				<WorkflowCanvas
					session={session}
					nodes={[{ ...source, source, kind: "table" }]}
					addTrigger={createRef()}
				/>
			)}
		</RemoteStudio>,
	);
	expect(screen.queryByLabelText("columns")).toBeNull();
	fireEvent.click(button("Add argument to trips"));
	fireEvent.click(button("flag"));
	const off = button("Set flag to false");
	off.focus();
	fireEvent.keyDown(off, { key: "Escape" });
	expect(screen.queryByRole("button", { name: "Remove flag" })).toBeNull();
	expect(document.activeElement).toBe(button("Add argument to trips"));
	fireEvent.click(button("Add argument to trips"));
	fireEvent.click(button("password"));
	expect(document.activeElement === button("Remove password")).toBe(true);
	fireEvent.keyDown(button("Remove password"), { key: "Escape" });
	expect(screen.queryByRole("button", { name: "Remove password" })).toBeNull();
	expect(document.activeElement).toBe(button("Add argument to trips"));
	fireEvent.click(button("Add argument to trips"));
	fireEvent.click(button("password"));
	fireEvent.click(button("Remove password"));
	expect(screen.queryByRole("button", { name: "Remove password" })).toBeNull();
	expect(document.activeElement).toBe(button("Add argument to trips"));
	expect(writer.commitGraphEdit).not.toHaveBeenCalled();
});
function inlineCanvas(initial = "2") {
	const bound = initial === "feed";
	const { source, remote } = fixture();
	const onCalls = vi.fn();
	const parameters = {
		key: "take",
		name: "take",
		label: "take",
		result: "Table",
		category: "Demo",
		aliases: [],
		arguments: [
			{
				label: "count rows",
				choices: bound ? ["feed"] : [],
				literal: true,
				widget: "integer" as const,
			},
		],
		defaults: [initial],
	};
	const graph = {
		...remote.graph,
		nodes: remote.graph.nodes.map((n) => ({ ...n, parameters })),
	};
	const { unmount } = render(
		<RemoteStudio remote={{ ...remote, graph }}>
			{(session) => (
				<WorkflowCanvas
					session={session}
					nodes={[{ ...source, source, kind: "scalar" }]}
					addTrigger={createRef()}
					onCalls={onCalls}
				/>
			)}
		</RemoteStudio>,
	);
	return {
		unmount,
		onCalls,
		remote,
		field: screen.getByLabelText("count rows") as HTMLInputElement,
	};
}
it("guards unsubmitted and invalid inline arguments until Escape", () => {
	const { onCalls, field } = inlineCanvas();
	fireEvent.change(field, { target: { value: "1.5" } });
	expect(onCalls).toHaveBeenLastCalledWith("draft");
	fireEvent.blur(field);
	expect(screen.getByRole("alert").textContent).toContain("valid value");
	expect(onCalls).toHaveBeenLastCalledWith("draft");
	fireEvent.keyDown(field, { key: "Escape" });
	expect(onCalls).toHaveBeenLastCalledWith("idle");
});

it("clears the draft status when its canvas closes", () => {
	const { onCalls, field, unmount } = inlineCanvas();
	fireEvent.change(field, { target: { value: "1.5" } });
	expect(onCalls).toHaveBeenLastCalledWith("draft");
	unmount();
	expect(onCalls).toHaveBeenLastCalledWith("idle");
});

it("locks inline arguments while remote history is pending", async () => {
	const { field, remote } = inlineCanvas();
	let finish!: () => void;
	remote.history.undo.mockReturnValueOnce(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	fireEvent.click(button("Undo"));
	expect(field.disabled).toBe(true);
	finish();
	await waitFor(() => expect(field.disabled).toBe(false));
});

it("keeps a rejected draft over a feed until Escape", () => {
	const { onCalls, field } = inlineCanvas("feed");
	fireEvent.change(field, { target: { value: "" } });
	const number = screen.getByRole("spinbutton") as HTMLInputElement;
	fireEvent.change(number, { target: { value: "1.5" } });
	fireEvent.blur(number);
	expect(onCalls).toHaveBeenLastCalledWith("draft");
	fireEvent.focus(number);
	fireEvent.blur(number);
	expect(number.value).toBe("1.5");
	expect(screen.getByRole("alert").textContent).toContain("valid value");
	expect(onCalls).toHaveBeenLastCalledWith("draft");
	fireEvent.keyDown(number, { key: "Escape" });
	expect(screen.queryByRole("spinbutton")).toBeNull();
	expect(screen.queryByRole("alert")).toBeNull();
	expect(onCalls).toHaveBeenLastCalledWith("idle");
});

it("restores the feed when an opened value is left untouched", () => {
	const { onCalls, field } = inlineCanvas("feed");
	fireEvent.change(field, { target: { value: "" } });
	fireEvent.blur(screen.getByRole("spinbutton"));
	expect(screen.queryByRole("spinbutton")).toBeNull();
	expect(onCalls).toHaveBeenLastCalledWith("idle");
});

// jsdom does not report badInput. Browsers leave the value empty for "-" or "1e".
function partial(field: HTMLElement, badInput: boolean) {
	Object.defineProperty(field, "validity", {
		configurable: true,
		value: { badInput, valid: !badInput },
	});
	fireEvent.input(field);
}
it.each(["", "feed"])(
	"guards an incomplete number and releases it when cleared from %j",
	(initial) => {
		const { onCalls, field } = inlineCanvas(initial);
		if (initial) fireEvent.change(field, { target: { value: "" } });
		const number = screen.getByRole("spinbutton");
		partial(number, true);
		expect(onCalls).toHaveBeenLastCalledWith("draft");
		fireEvent.blur(number);
		expect(screen.getByRole("alert").textContent).toContain("valid value");
		partial(number, false);
		expect(onCalls).toHaveBeenLastCalledWith("idle");
		fireEvent.blur(number);
		expect(screen.queryByRole("alert")).toBeNull();
		expect(onCalls).toHaveBeenLastCalledWith("idle");
	},
);

it("explains an incomplete number on Enter and keeps its guard", () => {
	const { onCalls } = inlineCanvas("");
	const number = screen.getByRole("spinbutton");
	number.focus();
	partial(number, true);
	fireEvent.keyDown(number, { key: "Enter" });
	expect(screen.getByRole("alert").textContent).toContain("valid value");
	expect(onCalls).toHaveBeenLastCalledWith("draft");
});

it.each(["erased", "submitted untouched"])(
	"restores the feed when an opened number is %s",
	(how) => {
		const { onCalls, field } = inlineCanvas("feed");
		fireEvent.change(field, { target: { value: "" } });
		const number = screen.getByRole("spinbutton");
		number.focus();
		if (how === "erased") {
			fireEvent.change(number, { target: { value: "5" } });
			expect(onCalls).toHaveBeenLastCalledWith("draft");
			fireEvent.change(number, { target: { value: "" } });
			expect(onCalls).toHaveBeenLastCalledWith("idle");
			fireEvent.blur(number);
		} else fireEvent.keyDown(number, { key: "Enter" });
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByRole("spinbutton")).toBeNull();
		expect(onCalls).toHaveBeenLastCalledWith("idle");
	},
);

it("releases the inline guard when Escape is pressed on the selector", () => {
	const { onCalls, field } = inlineCanvas("feed");
	fireEvent.change(field, { target: { value: "" } });
	const number = screen.getByRole("spinbutton");
	fireEvent.change(number, { target: { value: "1.5" } });
	fireEvent.blur(number);
	expect(onCalls).toHaveBeenLastCalledWith("draft");
	fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
	expect(screen.queryByRole("alert")).toBeNull();
	expect(screen.queryByRole("spinbutton")).toBeNull();
	expect(onCalls).toHaveBeenLastCalledWith("idle");
});

it.each(["escape", "refreshed", "retype"])(
	"submits the other rejected input once after restoring one: %s",
	async (method) => {
		const { source, remote, writer } = fixture();
		const argument = (label: string) => ({
			label,
			choices: [],
			literal: true,
			widget: "integer" as const,
		});
		const parameters = {
			key: "take",
			name: "take",
			label: "take",
			result: "Table",
			category: "Demo",
			aliases: [],
			arguments: [argument("count"), argument("offset")],
			defaults: ["2", "0"],
		};
		const graph = {
			...remote.graph,
			nodes: remote.graph.nodes.map((n) => ({ ...n, parameters })),
		};
		const trigger = createRef<HTMLButtonElement>();
		const view = (current: typeof graph) => (
			<RemoteStudio remote={{ ...remote, graph: current }}>
				{(session) => (
					<WorkflowCanvas
						session={session}
						nodes={[{ ...source, source, kind: "scalar" }]}
						addTrigger={trigger}
					/>
				)}
			</RemoteStudio>
		);
		const { rerender } = render(view(graph));
		writer.commitGraphEdit
			.mockRejectedValueOnce(Error("First"))
			.mockRejectedValueOnce(Error("Both"))
			.mockRejectedValueOnce(Error("Remaining"));
		const enter = (label: string, value?: string) => {
			const input = screen.getByLabelText(label);
			input.focus();
			if (value) fireEvent.change(input, { target: { value } });
			fireEvent.keyDown(input, { key: "Enter" });
		};
		enter("count", "3");
		await screen.findByText("First");
		enter("offset", "9");
		await screen.findByText("Both");
		if (method !== "retype") {
			fireEvent.keyDown(screen.getByLabelText("offset"), { key: "Escape" });
			const value = (label: string) =>
				(screen.getByLabelText(label) as HTMLInputElement).value;
			expect(value("offset")).toBe("0");
			expect(value("count")).toBe("3");
			expect(writer.commitGraphEdit).toHaveBeenCalledTimes(2);
			// A status check can replace the graph without changing its revision.
			if (method === "refreshed") rerender(view({ ...graph }));
			enter("count");
		} else enter("offset", "0");
		await waitFor(() =>
			expect(writer.commitGraphEdit).toHaveBeenCalledTimes(3),
		);
		expect(writer.commitGraphEdit).toHaveBeenLastCalledWith(
			expect.objectContaining({
				commands: [expect.objectContaining({ values: ["3", "0"] })],
			}),
		);
		await screen.findByText("Remaining");
		enter("count");
		await Promise.resolve();
		expect(writer.commitGraphEdit).toHaveBeenCalledTimes(3);
	},
);

it("does not resubmit unchanged rejected text on another Enter", async () => {
	const { field, remote } = inlineCanvas();
	const write = remote.writer.commitGraphEdit;
	write.mockRejectedValueOnce(Error("Rejected by the engine"));
	const enter = (value?: string) => {
		const input = screen.getByLabelText("count rows");
		input.focus();
		if (value) fireEvent.change(input, { target: { value } });
		fireEvent.keyDown(input, { key: "Enter" });
	};
	enter("3");
	await screen.findByText(/Rejected by the engine/);
	expect(write).toHaveBeenCalledOnce();
	expect(field.isConnected).toBe(true);
	enter();
	await Promise.resolve();
	expect(write).toHaveBeenCalledOnce();
	enter("4");
	await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
});

it("fades a name for as long as a field is open, and only then", async () => {
	const { writer, view, rerender } = setup();
	const fades = (name = "count") => {
		const { disabled, dataset } = button("Rename " + name);
		return [disabled, dataset.paused === undefined];
	};
	expect(fades()).toEqual([false, true]);
	fireEvent.click(button("Rename trips"));
	expect(fades()).toEqual([true, true]);
	// It stays faded while the field's own edit runs, and when that is refused.
	const input = screen.getByLabelText<HTMLInputElement>("Name");
	for (const refused of [true, false]) {
		let answer = () => {};
		writer.commitGraphEdit.mockImplementationOnce(
			() =>
				new Promise((resolve, reject) => {
					answer = () =>
						refused
							? reject(Error("Name in use"))
							: resolve({
									status: "committed",
									description: "Change",
									affected: ["a"],
									revision: 3,
								});
				}),
		);
		fireEvent.change(input, { target: { value: "rides" } });
		fireEvent.submit(input.form as HTMLFormElement);
		expect(input.disabled).toBe(true);
		expect(fades()).toEqual([true, true]);
		await act(async () => answer());
		expect(fades()).toEqual([refused, true]);
	}
	// A Code draft pauses the names without fading them.
	rerender(view(false, 2, { source: "", baseRevision: 2, status: "editing" }));
	expect(fades()).toEqual([true, false]);
	rerender(view(true));
	expect(fades()).toEqual([true, false]);
	expect(button("Change expression for count").dataset.paused).toBeDefined();
	// With a field open, losing the connection changes nothing.
	rerender(view());
	fireEvent.click(button("Rename trips"));
	rerender(view(true));
	expect(fades()).toEqual([true, true]);
});
