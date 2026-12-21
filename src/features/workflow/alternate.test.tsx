import { WorkflowSession, type WorkflowSnapshot } from "@analytics-studio/sdk";
import { isolateHistory, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { expect, it, vi } from "vitest";
import { Expression } from "./step-edit";
import { Workflow } from "./workflow";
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
// jsdom does not implement native dialog activation.
HTMLDialogElement.prototype.showModal ??= function () {
	this.open = true;
};
it.each([undefined, "Decimal places"])(
	"uses the menu for a literal input with parameter label %s",
	async (parameterLabel) => {
		const initial = snapshot("n <-  160");
		const session = new WorkflowSession(
			{
				...initial,
				steps: initial.steps.map((step) => ({
					...step,
					insert: {
						argument: "value",
						label: "Insert round",
						defaultValue: "1",
						...(parameterLabel && { parameterLabel }),
					},
					bindings: [{ kind: "scalar", argument: "value", literal: "160" }],
				})),
			},
			{
				patch: (source) => source,
				evaluate: async (source) => snapshot(source),
				close: () => {},
			},
		);
		const { container } = render(<Live session={session} />);
		expect(container.querySelector("[data-insert]")).toBeNull();
		const user = userEvent.setup();
		await user.click(screen.getByRole("button", { name: "Actions for n" }));
		await user.click(
			screen.getByRole("button", { name: "Insert round before n" }),
		);
		const label = parameterLabel ?? "Parameter";
		expect(
			screen.getByRole("button", {
				name: "Insert round",
				description: `value · ${label}`,
			}),
		).toBeTruthy();
		expect(
			screen.getByRole<HTMLInputElement>("textbox", { name: label }).value,
		).toBe("1");
	},
);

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
	await user.click(screen.getByRole("button", { name: "Actions for n" }));
	await userEvent
		.setup()
		.click(screen.getByRole("button", { name: "Show in Code" }));
	await waitFor(() =>
		expect(EditorView.findFromDOM(editor)?.state.sliceDoc(6)).toBe("160"),
	);
	const view = EditorView.findFromDOM(editor);
	expect(view?.state.selection.main.from).toBe(6);
	expect(view?.state.selection.main.to).toBe(9);
	await user.click(
		screen.getByRole("button", { name: "Change expression for n" }),
	);
	const value = screen.getByLabelText("Value");
	await user.clear(value);
	await user.type(value, "300");
	await user.keyboard("{Enter}");
	await waitFor(() => expect(view?.state.doc.toString()).toBe("n <-  300"));
	await user.click(screen.getByRole("button", { name: "Undo" }));
	expect(view?.state.doc.toString()).toBe("n <-  160");
});

it("retains CRLF during edits and clears local undo on workflow Undo", async () => {
	const initial = snapshot("n <-  160\r\n");
	const session = new WorkflowSession(initial, {
		evaluate: async (source) => snapshot(source),
		close: () => {},
	});
	render(<Live session={session} />);
	const view = EditorView.findFromDOM(await screen.findByRole("textbox"));
	if (!view) throw new Error("Missing editor");
	for (const insert of ["300", "161"]) {
		await act(async () => {
			view.dispatch({
				changes: { from: 6, to: 9, insert },
				annotations: isolateHistory.of("full"),
			});
		});
	}
	expect(undoDepth(view.state)).toBe(2);
	expect(session.read().source).toBe("n <-  161\r\n");
	act(() => {
		session.undo();
		session.undo();
	});
	expect(session.read().source).toBe(initial.source);
	expect(undoDepth(view.state)).toBe(0);
});

it.each([
	["Query failed", "Query failed"],
	["", "Evaluation failed"],
])(
	"retains Code history and card input after rejection: %s",
	async (message, diagnostic) => {
		let fail!: (reason: Error) => void;
		const session = new WorkflowSession(snapshot("n <-  200"), {
			patch: (_, edit) => `n <-  ${edit.value}`,
			evaluate: async (source) => {
				if (source.endsWith("300"))
					return new Promise<WorkflowSnapshot>((_, reject) => {
						fail = reject;
					});
				return snapshot(source);
			},
			close: () => {},
		});
		const user = userEvent.setup();
		render(<Live session={session} />);
		const editor = await screen.findByRole("textbox");
		const view = EditorView.findFromDOM(editor);
		if (!view) throw new Error("Missing editor");
		await act(async () => {
			view.dispatch({ changes: { from: 6, to: 9, insert: "160" } });
		});
		expect(session.read().status).toBe("applied");
		expect(undoDepth(view.state)).toBe(1);
		await user.click(
			screen.getByRole("button", { name: "Change expression for n" }),
		);
		const value = screen.getByLabelText("Value");
		await user.clear(value);
		await user.type(value, "300");
		await user.keyboard("{Enter}");
		expect(session.read().status).toBe("pending");
		expect(view.state.doc.toString()).toBe("n <-  160");
		await act(async () => fail(new Error(message)));
		expect(
			(await screen.findByRole("alert")).closest("form")?.textContent,
		).toContain(diagnostic);
		expect(undoDepth(view.state)).toBe(1);
		expect(document.activeElement).toBe(value);
		expect(screen.getByDisplayValue("300")).toBe(value);
		expect(EditorView.findFromDOM(editor)?.state.doc.toString()).toBe(
			"n <-  160",
		);
		await user.clear(value);
		await user.type(value, "212");
		await user.keyboard("{Enter}");
		await waitFor(() => expect(session.read().source).toBe("n <-  212"));
		expect(screen.queryByRole("alert")).toBeNull();
		expect(screen.queryByLabelText("Value")).toBeNull();
	},
);

it.each(["success", "failure"])(
	"ignores a discarded card's late %s during retry",
	async (outcome) => {
		const replies: Array<{
			resolve: () => void;
			reject: (error: Error) => void;
		}> = [];
		const session = new WorkflowSession(snapshot("n <-  160"), {
			patch: (_, edit) => `n <-  ${edit.value}`,
			evaluate: (source) =>
				new Promise((resolve, reject) => {
					replies.push({ resolve: () => resolve(snapshot(source)), reject });
				}),
			close: () => {},
		});
		const user = userEvent.setup();
		render(<Live session={session} />);
		await screen.findByRole("textbox");
		const click = (name: string) =>
			user.click(screen.getByRole("button", { name }));
		await click("Change expression for n");
		const value = screen.getByLabelText("Value");
		for (const input of ["300", "212"]) {
			await user.clear(value);
			await user.type(value, input);
			await user.keyboard("{Enter}");
			if (input === "300") act(() => session.discard());
		}
		expect(replies).toHaveLength(2);
		await act(async () => {
			if (outcome === "success") replies[0]?.resolve();
			else replies[0]?.reject(new Error("Discarded"));
		});
		expect(screen.getByDisplayValue("212")).toBe(value);
		await act(async () => replies[1]?.reject(new Error("Retry failed")));
		expect((await screen.findByRole("alert")).textContent).toBe("Retry failed");
		expect(screen.getByDisplayValue("212")).toBe(value);
		expect(session.read().source).toBe("n <-  160");
	},
);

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
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Actions for n" }));
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Show in Code" }));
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
it("retains the new card and attempted name after a delayed append failure", async () => {
	let reject!: (error: Error) => void;
	const session = new WorkflowSession(snapshot("n <-  160"), {
		operations: () => [
			{
				id: "copy",
				name: "copy",
				producer: "n",
				label: "Copy",
				arguments: [],
				validate: () => undefined,
				append: (name) => "n <-  160\n" + name + " <- n",
			},
		],
		evaluate: () =>
			new Promise((_, fail) => {
				reject = fail;
			}),
		close: () => {},
	});
	const user = userEvent.setup();
	render(<Live session={session} />);
	const add = screen.getByRole("button", { name: "Add step from n" });
	const dialog = add.parentElement?.querySelector<HTMLDialogElement>(
		'dialog[aria-label="Add step"]',
	);
	if (!dialog) throw new Error("Missing add dialog");
	dialog.close = () => {
		dialog.open = false;
		dialog.dispatchEvent(new Event("close"));
	};
	await user.click(add);
	await user.click(screen.getByRole("button", { name: "Copy · from n" }));
	const field = screen.getByLabelText<HTMLInputElement>("Name for copy");
	expect(dialog.open).toBe(false);
	expect(field.disabled).toBe(true);
	await act(async () => reject(new Error("Failed to copy")));
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Failed to copy",
	);
	expect(field.value).toBe("copy");
	expect(field.disabled).toBe(false);
});
it.each(['sample("a\\"b")', 'unfinished("text'])(
	"preserves expression text %s",
	(expression) => {
		const { container } = render(
			<Expression
				step={{
					id: "x",
					name: "x",
					expression,
					result: { kind: "scalar", value: 1 },
				}}
			/>,
		);
		expect(container.textContent).toBe(expression);
	},
);
it("keeps the heading anchor only for the argument missing an offset", () => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			disconnect() {}
		},
	);
	try {
		const scalar = (name: string) => ({
			name,
			id: name,
			expression: "1",
			result: { kind: "scalar" as const, value: 1 },
		});
		const { container } = render(
			<Workflow
				snapshot={{
					source: "",
					logs: [],
					steps: [
						scalar("a"),
						scalar("b"),
						{
							...scalar("c"),
							expression: "combine(a, b)",
							bindings: [
								{ kind: "scalar", argument: "first", stepId: "a", offset: 8 },
								{ kind: "scalar", argument: "second", stepId: "b" },
							],
						},
					],
				}}
			/>,
		);
		const anchors = container.querySelectorAll<HTMLElement>(".heading-anchor");
		expect(Array.from(anchors, (a) => a.style.display)).toEqual(["none", ""]);
	} finally {
		vi.unstubAllGlobals();
	}
});
