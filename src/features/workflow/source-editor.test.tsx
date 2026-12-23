import { undo, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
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

async function startDraft(consent?: {
	authorize: () => boolean;
	authorized: boolean;
}) {
	const applySource =
		vi.fn<import("@analytics-studio/sdk").SourceDraftEditor["applySource"]>();
	const props = {
		snapshot,
		sourceEditor: { applySource, consent },
		sourceRevision: 7,
	};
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
	const { view } = await startDraft();
	expect(screen.queryByRole("button", { name: "Actions for n" })).toBeNull();
	fireEvent.keyDown(view.contentDOM, { key: "Escape" });
	expect(screen.getByRole("button", { name: "Actions for n" })).toBeTruthy();
});

it("updates automatically, retaining rejected text until Escape", async () => {
	const { view, applySource } = await startDraft();
	expect(applySource).not.toHaveBeenCalled();
	applySource.mockRejectedValueOnce(Error("Invalid module"));
	expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
	await waitFor(() => expect(applySource).toHaveBeenCalledOnce());
	expect(applySource).toHaveBeenCalledWith("n = 2", 7);
	expect(await screen.findByText("Invalid module")).toBeTruthy();
	expect(view.state.sliceDoc()).toBe("n = 2");
	fireEvent.keyDown(view.contentDOM, { key: "Escape" });
	expect(view.state.sliceDoc()).toBe("n = 1");
	expect(screen.queryByText("Invalid module")).toBeNull();
});
it("retains typing while a write is pending", async () => {
	const { view, applySource, ui, props } = await startDraft();
	let finish!: () => void;
	applySource.mockReturnValue(
		new Promise((resolve) => {
			finish = () =>
				resolve({ snapshot: { ...snapshot, source: "n = 2" }, revision: 8 });
		}),
	);
	await waitFor(() => expect(applySource).toHaveBeenCalledOnce());
	vi.useFakeTimers();
	try {
		act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "3" } }));
		await act(() => vi.advanceTimersByTimeAsync(500));
		await act(async () => finish());
		expect(view.state.sliceDoc()).toBe("n = 3");
		expect(applySource).toHaveBeenCalledOnce();
		ui.rerender(
			<Disconnected.Provider value={false}>
				<Workflow
					{...props}
					sourceRevision={8}
					snapshot={{ ...snapshot, source: "n = 2" }}
				/>
			</Disconnected.Provider>,
		);
		await act(() => vi.advanceTimersByTimeAsync(1));
		expect(applySource).toHaveBeenLastCalledWith("n = 3", 8);
	} finally {
		vi.useRealTimers();
	}
});

it("prevents writes to a newer revision without dropping the draft", async () => {
	const { view, props, ui } = await startDraft();
	ui.rerender(
		<Disconnected.Provider value={false}>
			<Workflow {...props} sourceRevision={8} />
		</Disconnected.Provider>,
	);
	await new Promise((resolve) => setTimeout(resolve, 500));
	expect(props.sourceEditor.applySource).not.toHaveBeenCalled();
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
	await new Promise((resolve) => setTimeout(resolve, 500));
	expect(props.sourceEditor.applySource).not.toHaveBeenCalled();
	expect(view.state.sliceDoc()).toBe("n = 2");
});

it("retains local undo and the cursor after automatic confirmation", async () => {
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
	await waitFor(() => expect(applySource).toHaveBeenCalledOnce());
	expect(view.state.sliceDoc()).toBe("n = 2");
	expect(view.state.selection.main.head).toBe(4);
	expect(undoDepth(view.state)).toBe(1);
	act(() => {
		undo(view);
	});
	expect(view.state.sliceDoc()).toBe("n = 1");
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
it("requires explicit consent, coalesces typing and clears timers on unmount", async () => {
	const authorize = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
	const { view, applySource, ui } = await startDraft({
		authorize,
		get authorized() {
			return authorize.mock.calls.length >= 2;
		},
	});
	vi.useFakeTimers();
	try {
		const enable = screen.getByRole("button", { name: "Enable live editing" });
		fireEvent.click(enable);
		act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "3" } }));
		await act(() => vi.advanceTimersByTimeAsync(800));
		expect(authorize).toHaveBeenCalledOnce();
		expect(applySource).not.toHaveBeenCalled();
		fireEvent.click(enable);
		await act(() => vi.advanceTimersByTimeAsync(200));
		act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "4" } }));
		await act(() => vi.advanceTimersByTimeAsync(399));
		expect(applySource).not.toHaveBeenCalled();
		applySource.mockRejectedValue(Error("Invalid"));
		await act(() => vi.advanceTimersByTimeAsync(1));
		expect(applySource).toHaveBeenCalledWith("n = 4", 7);
		act(() => view.dispatch({ changes: { from: 4, to: 5, insert: "5" } }));
		ui.unmount();
		await vi.advanceTimersByTimeAsync(500);
		expect(applySource).toHaveBeenCalledOnce();
	} finally {
		vi.useRealTimers();
	}
});

it("pauses automatic submission throughout composition", async () => {
	const { view, applySource } = await startDraft();
	fireEvent.compositionStart(view.contentDOM);
	await new Promise((resolve) => setTimeout(resolve, 500));
	expect(applySource).not.toHaveBeenCalled();
	applySource.mockRejectedValueOnce(Error("test"));
	fireEvent.compositionEnd(view.contentDOM);
	await waitFor(() => expect(applySource).toHaveBeenCalledOnce());
});
it("isolates undo across a pending automatic write", async () => {
	const { view, applySource } = await startDraft();
	let finish!: () => void;
	applySource.mockReturnValue(
		new Promise((resolve) => {
			finish = () =>
				resolve({ snapshot: { ...snapshot, source: "n = 2" }, revision: 8 });
		}),
	);
	await waitFor(() => expect(applySource).toHaveBeenCalledOnce());
	act(() => view.dispatch({ changes: { from: 5, insert: "3" } }));
	await act(async () => finish());
	act(() => {
		undo(view);
	});
	expect(view.state.sliceDoc()).toBe("n = 2");
});
