import { WorkflowSession, type WorkflowSnapshot } from "@analytics-studio/sdk";
import { isolateHistory, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { expect, it } from "vitest";
import { Live } from "./workspace";

function snapshot(source: string): WorkflowSnapshot {
	const expression = source.slice(6);
	return {
		source,
		logs: [],
		steps: [
			{
				id: "n",
				name: "n",
				editableValue: true,
				expression,
				range: { from: 6, to: source.length },
				result: { kind: "scalar", value: Number(expression) },
			},
		],
	};
}
// jsdom has no layout. CodeMirror measures text ranges during animation frames.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});
it("selects and edits through an adapter using arrow syntax", async () => {
	const session = new WorkflowSession(snapshot("n <-  160"), {
		patch: (_, edit) => `${edit.name} <-  ${edit.value}`,
		evaluate: async (source) => snapshot(source),
		close: () => {},
	});
	const user = userEvent.setup();
	render(<Live session={session} />);
	const editor = await screen.findByRole("textbox", {
		name: "Workflow source",
	});
	await user.click(screen.getByRole("button", { name: "n" }));
	await waitFor(() =>
		expect(EditorView.findFromDOM(editor)?.state.sliceDoc(6)).toBe("160"),
	);
	const view = EditorView.findFromDOM(editor);
	expect(view?.state.selection.main.from).toBe(6);
	expect(view?.state.selection.main.to).toBe(9);
	await user.click(screen.getByRole("button", { name: "Edit n" }));
	const value = screen.getByLabelText("Value");
	await user.clear(value);
	await user.type(value, "300");
	await user.click(screen.getByRole("button", { name: "Update" }));
	await waitFor(() => expect(view?.state.doc.toString()).toBe("n <-  300"));
	await user.click(screen.getByRole("button", { name: "Undo" }));
	expect(view?.state.doc.toString()).toBe("n <-  160");
});

it("clears local undo on Discard even when only line endings differ", async () => {
	const initial = snapshot("n <-  160\r\n");
	const session = new WorkflowSession(initial, {
		evaluate: async (source) => snapshot(source),
		close: () => {},
	});
	render(<Live session={session} />);
	const view = EditorView.findFromDOM(await screen.findByRole("textbox"));
	if (!view) throw new Error("Missing editor");
	for (const insert of ["300", "160"]) {
		await act(async () => {
			view.dispatch({
				changes: { from: 6, to: 9, insert },
				annotations: isolateHistory.of("full"),
			});
		});
	}
	expect(undoDepth(view.state)).toBe(2);
	expect(session.read().source).toBe("n <-  160\n");
	await userEvent
		.setup()
		.click(screen.getByRole("button", { name: "Discard" }));
	expect(session.read().source).toBe(initial.source);
	expect(undoDepth(view.state)).toBe(0);
});

it.each(["move only", "old first", "new first"])(
	"reconciles a pending caret move: %s",
	async (order) => {
		function pair(n: string, m = "42"): WorkflowSnapshot {
			const first = snapshot(`n <-  ${n}`);
			const source = `${first.source}\nm <-  ${m}`;
			return {
				...first,
				source,
				steps: [
					...first.steps,
					{
						id: "m",
						name: "m",
						expression: m,
						range: { from: source.length - m.length, to: source.length },
						result: { kind: "scalar", value: Number(m) },
					},
				],
			};
		}
		const replies: Array<(value: WorkflowSnapshot) => void> = [];
		const session = new WorkflowSession(pair("160"), {
			evaluate: () =>
				new Promise((resolve) => {
					replies.push(resolve);
				}),
			close: () => {},
		});
		render(<Live session={session} />);
		const view = EditorView.findFromDOM(await screen.findByRole("textbox"));
		if (!view) throw new Error("Missing editor");
		await userEvent.setup().click(screen.getByRole("button", { name: "n" }));
		act(() => {
			view.dispatch({ changes: { from: 6, to: 9, insert: "9" } });
		});
		act(() => {
			view.dispatch({ selection: { anchor: view.state.doc.length - 1 } });
		});
		if (order !== "move only") {
			act(() => {
				view.dispatch(view.state.replaceSelection("7"));
			});
			expect(replies).toHaveLength(2);
			if (order === "old first") await act(async () => replies[0]?.(pair("9")));
			await act(async () => replies[1]?.(pair("9", "472")));
		}
		if (order !== "old first") await act(async () => replies[0]?.(pair("9")));
		expect(
			screen.getByRole("article", { name: "m" }).getAttribute("data-selected"),
		).toBe("true");
	},
);
