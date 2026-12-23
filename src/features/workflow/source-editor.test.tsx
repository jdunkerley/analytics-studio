import { undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Shell } from "@/features/shell/shell";
import { Disconnected } from "./add-step";
import { Workflow } from "./workflow";

Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});

const snapshot = {
	source: "n = 1",
	logs: [],
	steps: [
		{
			id: "n",
			name: "n",
			expression: "1",
			range: { from: 4, to: 5 },
			result: { kind: "scalar" as const, value: 1 },
		},
	] as const,
};
it("does not offer range navigation without an editor", () => {
	render(<Workflow snapshot={snapshot} />);
	expect(screen.queryByRole("button", { name: "Actions for n" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Code" }));
	expect(document.querySelector("pre")?.textContent).toBe(snapshot.source);
});

async function startDraft() {
	const applySource =
		vi.fn<import("@analytics-studio/sdk").SourceDraftEditor["applySource"]>();
	const props = { snapshot, sourceEditor: { applySource }, sourceRevision: 7 };
	const ui = render(
		<Disconnected.Provider value={false}>
			<Workflow {...props} />
		</Disconnected.Provider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Code" }));
	const view = EditorView.findFromDOM(
		await screen.findByRole("textbox", { name: "Workflow source" }),
	);
	if (!view) throw Error("Missing editor");
	act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "2" } }));
	return { view, applySource, ui, props };
}
it("hides confirmed range navigation until a draft is discarded", async () => {
	await startDraft();
	expect(screen.queryByRole("button", { name: "Actions for n" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Discard" }));
	expect(screen.getByRole("button", { name: "Actions for n" })).toBeTruthy();
});

it("only executes on Apply, retaining rejected text until Discard", async () => {
	const { view, applySource } = await startDraft();
	expect(applySource).not.toHaveBeenCalled();
	applySource.mockRejectedValueOnce(Error("Invalid module"));
	fireEvent.click(screen.getByRole("button", { name: "Apply" }));
	expect(applySource).toHaveBeenCalledWith("n = 2", 7);
	expect(await screen.findByText("Invalid module")).toBeTruthy();
	expect(view.state.sliceDoc()).toBe("n = 2");
	fireEvent.click(screen.getByRole("button", { name: "Discard" }));
	expect(view.state.sliceDoc()).toBe("n = 1");
	expect(screen.queryByText("Invalid module")).toBeNull();
});
it("protects an in-flight draft from typing and repeat writes", async () => {
	const { view, applySource } = await startDraft();
	let finish!: () => void;
	applySource.mockReturnValue(
		new Promise((resolve) => {
			finish = () =>
				resolve({ snapshot: { ...snapshot, source: "n = 2" }, revision: 8 });
		}),
	);
	const apply = screen.getByRole<HTMLButtonElement>("button", {
		name: "Apply",
	});
	fireEvent.click(apply);
	expect(apply.disabled).toBe(true);
	act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "3" } }));
	expect(view.state.sliceDoc()).toBe("n = 2");
	await act(async () => finish());
	expect(apply.disabled).toBe(true);
});

it("prevents writes to a newer revision without dropping the draft", async () => {
	const { view, props, ui } = await startDraft();
	ui.rerender(
		<Disconnected.Provider value={false}>
			<Workflow {...props} sourceRevision={8} />
		</Disconnected.Provider>,
	);
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "Apply" }).disabled,
	).toBe(true);
	expect(view.state.sliceDoc()).toBe("n = 2");
});

it("guards navigation only while dirty", async () => {
	const { view } = await startDraft();
	const leave = () =>
		window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
	expect(leave()).toBe(false);
	act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "1" } }));
	expect(leave()).toBe(true);
});

it("blocks writes after disconnect but keeps the draft available", async () => {
	const { view, ui, props } = await startDraft();
	ui.rerender(
		<Disconnected.Provider value={true}>
			<Workflow {...props} />
		</Disconnected.Provider>,
	);
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "Apply" }).disabled,
	).toBe(true);
	expect(view.state.sliceDoc()).toBe("n = 2");
});

it("leaves committed edits to project undo while preserving the cursor", async () => {
	const { view, ui, props, applySource } = await startDraft();
	act(() => view.dispatch({ selection: { anchor: 4 } }));
	applySource.mockImplementation(async (source) => {
		ui.rerender(
			<Disconnected.Provider value={false}>
				<Workflow
					{...props}
					snapshot={{ ...snapshot, source }}
					sourceRevision={8}
				/>
			</Disconnected.Provider>,
		);
		return { snapshot: { ...snapshot, source }, revision: 8 };
	});
	await act(async () => {
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
	});
	expect(view.state.sliceDoc()).toBe("n = 2");
	expect(view.state.selection.main.head).toBe(4);
	expect(undoDepth(view.state)).toBe(0);
});

it("keeps the current project if the user cancels leaving a draft", async () => {
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
	try {
		render(
			<Shell>
				<Workflow
					snapshot={snapshot}
					sourceEditor={{ applySource: vi.fn() }}
					sourceRevision={1}
				/>
			</Shell>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Code" }));
		const view = EditorView.findFromDOM(await screen.findByRole("textbox"));
		act(() => view?.dispatch({ changes: { from: 4, to: 5, insert: "2" } }));
		fireEvent.click(screen.getByLabelText("File"));
		const next = screen.getByRole("button", { name: "Structured graph" });
		fireEvent.click(next);
		expect(confirm).toHaveBeenCalledOnce();
		expect(next.hasAttribute("aria-current")).toBe(false);
	} finally {
		confirm.mockRestore();
	}
});

it("links a mapped member expression to Code even with a hidden local form", async () => {
	const source = "trips = 1\r\ncount = trips.row_count";
	const steps = [
		{
			...snapshot.steps[0],
			id: "source",
			name: "trips",
			range: { from: 8, to: 9 },
		},
		{
			...snapshot.steps[0],
			id: "count",
			name: "count",
			expression: "trips.row_count",
			range: { from: 19, to: source.length },
			bindings: [
				{
					kind: "scalar" as const,
					argument: "self",
					offset: 0,
					stepId: "source",
				},
			],
		},
	];
	render(
		<>
			<div hidden className="step">
				<form />
			</div>
			<Workflow
				snapshot={{ source, steps, logs: [] }}
				sourceEditor={{ applySource: vi.fn() }}
				sourceRevision={7}
			/>
		</>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Actions for count" }));
	fireEvent.click(screen.getByRole("button", { name: "Show in Code" }));
	const box = await screen.findByRole("textbox");
	const view = EditorView.findFromDOM(box);
	if (!view) throw Error("Missing editor");
	const selection = view.state.selection.main;
	expect(view.state.sliceDoc(selection.from, selection.to)).toBe(
		"trips.row_count",
	);
	expect(box.querySelector(".reference")?.textContent).toBe("trips");
	act(() =>
		view.dispatch({
			changes: { from: selection.from, to: selection.to, insert: "2" },
		}),
	);
	expect(view.state.sliceDoc()).toBe("trips = 1\ncount = 2");
});
