import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { LeaveGuard } from "@/features/shell/shell";
import { AsyncComponents, Disconnected } from "./add-step";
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
	const view = (
		lost = false,
		revision = 2,
		status: "draft" | "applied" = "applied",
	) => (
		<Disconnected.Provider value={lost}>
			<AsyncComponents.Provider
				value={{ ...remote, graph: { ...remote.graph, revision } }}
			>
				<WorkflowCanvas
					nodes={[
						{ ...source, source, kind: "scalar" },
						{ ...downstream, source: downstream, kind: "scalar" },
					]}
					addTrigger={createRef()}
					status={status}
				/>
			</AsyncComponents.Provider>
		</Disconnected.Provider>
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
	const snapshot = {
		steps: [source],
		source: "trips = table.take 2",
		logs: [],
	};
	const view = (lost: boolean) => (
		<LeaveGuard.Provider value={guard}>
			<Disconnected.Provider value={lost}>
				<AsyncComponents.Provider value={remote}>
					<Workflow
						snapshot={snapshot}
						sourceRevision={2}
						sourceEditor={{ applySource: vi.fn() }}
					/>
				</AsyncComponents.Provider>
			</Disconnected.Provider>
		</LeaveGuard.Provider>
	);
	try {
		const ui = render(view(false));
		fireEvent.click(button("Change expression for trips"));
		const draft = screen.getByLabelText("Expression");
		fireEvent.change(draft, { target: { value: "table.take 7" } });
		fireEvent.blur(draft);
		expect(guard.current?.()).toBe(false);
		expect(guard.current?.()).toBe(true);
		expect(writer.commitGraphEdit).not.toHaveBeenCalled();
		confirm.mockClear().mockReturnValueOnce(false);
		fireEvent.keyDown(draft, { key: "Escape" });
		fireEvent.click(button("Rename trips"));
		const input = screen.getByLabelText("Name") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "rides" } });
		fireEvent.blur(input);
		expect(writer.commitGraphEdit).not.toHaveBeenCalled();
		expect(guard.current?.()).toBe(false);
		expect(guard.current?.()).toBe(true);
		confirm.mockClear().mockReturnValueOnce(false);
		if (!input.form) throw Error("Missing form");
		fireEvent.submit(input.form);
		ui.rerender(view(true));
		expect(guard.current?.()).toBe(false);
		expect(confirm).not.toHaveBeenCalled();
		fail(Error("Connection lost"));
		await screen.findByText("Connection lost");
		fireEvent.blur(input);
		expect(screen.getByText("Connection lost")).toBeTruthy();
		expect(writer.commitGraphEdit).toHaveBeenCalledOnce();
		expect(guard.current?.()).toBe(false);
		expect(input.value).toBe("rides");
		expect(guard.current?.()).toBe(true);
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
	rerender(view(false, 2, "draft"));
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

it("requires explicit submit even after changing rejected text", async () => {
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
	expect((await screen.findByRole("alert")).textContent).toBe("Again");
	fireEvent.change(input, { target: { value: "table.take 3" } });
	fireEvent.blur(input);
	expect(writer.commitGraphEdit).toHaveBeenCalledTimes(2);
	fireEvent.submit(input.form);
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
	expect(writer.commitGraphEdit).not.toHaveBeenCalled();
	fireEvent.submit(input.form);
	expect((await screen.findByRole("alert")).textContent).toBe("Name in use");
	expect(screen.getByDisplayValue("rides")).toBe(document.activeElement);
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
