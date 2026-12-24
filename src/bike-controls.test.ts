import {
	createStudioSession,
	type StudioSession,
	sourceSession,
	WorkflowSession,
} from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, createRef } from "react";
import { expect, it, vi } from "vitest";
import { CardArguments } from "@/features/workflow/arguments";
import { Calls, useCalls } from "@/features/workflow/calls";
import { changeStep } from "@/features/workflow/graph-edit";
import { Outputs } from "@/features/workflow/outputs";
import { StreamAction } from "@/features/workflow/stream-action";
import { bikeGraph } from "./bike-graph";
import { bikeComponents } from "./bike-operations";
import { bikeEngine } from "./test/bike-fixture";

/** The shared Bike engine, with its discovery watched. */
function setup(source?: string) {
	const { engine: session, evaluate } = bikeEngine(source);
	const discover = vi.spyOn(session, "discover");
	return { session, discover, evaluate };
}

it("discovers one batch for a wire and commits its previewed command only at the original revision", async () => {
	const { session, evaluate, discover } = setup();
	const studio = createStudioSession(sourceSession(session));
	const { graphId, revision } = studio.read().graph;
	const producer = { nodeId: "stations", portId: "result" };
	const found = await studio.discover({
		graphId,
		revision,
		context: { kind: "targets", producer },
	});
	if (found.kind !== "targets") throw Error(found.kind);
	expect(discover).toHaveBeenCalledTimes(1);
	const sum = found.choices.find((c) => c.target.nodeId === "total");
	if (sum?.preview.status !== "ready") throw Error("Expected a compatible sum");
	expect(found.choices.some((c) => c.preview.status === "rejected")).toBe(true);
	expect(evaluate).not.toHaveBeenCalled();
	const edit = { graphId, baseRevision: revision, commands: [sum.command] };
	expect((await studio.commit(edit)).status).toBe("committed");
	expect(session.read().source).toContain("sum(stations");
	session.undo();
	expect((await studio.commit(edit)).status).toBe("conflict");
	expect(evaluate).toHaveBeenCalledTimes(1);
});

it("offers sources and what extends a card in one answer", async () => {
	const { session, discover } = setup("");
	const studio = createStudioSession(sourceSession(session));
	async function offered() {
		const { graphId, revision } = studio.read().graph;
		const context = { kind: "source" } as const;
		const found = await studio.discover({ graphId, revision, context });
		if (found.kind !== "components") throw Error(found.kind);
		return found.components;
	}
	const source = (await offered()).find((c) => c.key === "bike.trips");
	if (!source) throw Error("Expected a source");
	await studio.calls.start(source);
	discover.mockClear();
	expect((await offered()).map((c) => [c.key, c.producer?.nodeId])).toEqual([
		["bike.number", undefined],
		["bike.filter", "stations"],
		["bike.sum", "stations"],
	]);
	expect(discover).toHaveBeenCalledTimes(1);
});

const threshold = (literal: string) => ({
	id: "busy",
	name: "busy",
	reconnect: { argument: "at_least", literal },
});
it("lets only the submitting form retry a rejected evaluation", async () => {
	const { session, evaluate } = setup();
	const form = { current: 0 };
	const edit = threshold("201");
	evaluate.mockRejectedValueOnce(Error("Query failed"));
	await expect(changeStep(session, edit, form)).rejects.toThrow("Query failed");
	expect(form.current).toBe(1);
	await expect(changeStep(session, edit, { current: 0 })).rejects.toThrow(
		"Workflow changed",
	);
	await changeStep(session, threshold("202"), form);
	expect(session.read().source).toContain("at_least=202");
	expect(evaluate).toHaveBeenCalledTimes(2);
	session.undo();
	expect(session.read().source).toBe(evaluateBikeTrips(200).source);
});
it("does not refresh a form when a pending submission is discarded", async () => {
	const { session } = setup();
	const form = { current: 0 };
	const edit = threshold("201");
	const pending = changeStep(session, edit, form);
	session.discard();
	await expect(pending).rejects.toThrow("Workflow changed");
	expect(form.current).toBe(0);
	await expect(changeStep(session, edit, form)).rejects.toThrow(
		"Workflow changed",
	);
});
it("accepts an unchanged reconnect without evaluation or history", async () => {
	const { session, evaluate } = setup();
	await changeStep(
		session,
		{
			id: "busy",
			name: "busy",
			reconnect: { argument: "at_least", stepId: "minimum" },
		},
		{ current: 0 },
	);
	expect(evaluate).not.toHaveBeenCalled();
	expect(session.read().revision).toBe(0);
	expect(session.canUndo).toBe(false);
});
HTMLDialogElement.prototype.showModal ??= function () {
	this.open = true;
};
HTMLDialogElement.prototype.close ??= function () {
	this.open = false;
};
it("requests one target batch for a pointer click on a connected output", async () => {
	const { session, discover } = setup();
	const steps = session.read().snapshot.steps;
	const step = steps.find((s) => s.id === "minimum");
	if (!step) throw Error("Expected minimum");
	render(
		createElement(
			"div",
			{ className: "canvas" },
			createElement(Outputs, {
				session: createStudioSession(sourceSession(session)),
				step,
				steps,
			}),
		),
	);
	const button = screen.getByRole("button", {
		name: /Move minimum connection/,
	});
	Object.assign(button, {
		setPointerCapture: vi.fn(),
		hasPointerCapture: () => false,
	});
	const user = userEvent.setup();
	await user.click(button);
	expect(button.setPointerCapture).toHaveBeenCalledTimes(1);
	expect(discover).toHaveBeenCalledTimes(1);
});
it.each([true, false])(
	"uses discovered insert availability and defaults (%s)",
	async (available) => {
		const { session, discover, evaluate } = setup(
			evaluateBikeTrips(200)
				.source.replace(/^busy = .*\n/m, "")
				.replace("sum(busy", "sum(stations"),
		);
		const steps = session.read().snapshot.steps;
		const total = steps.find((s) => s.id === "total");
		if (!total) throw Error("Expected sum");
		const step = {
			...total,
			insert: {
				argument: "table",
				label: "Insert filter",
				defaultValue: "200",
				component: bikeComponents.Filter,
			},
		};
		discover.mockReturnValue({
			kind: "components",
			components: available
				? [
						{
							...bikeComponents.Filter,
							label: "Insert custom filter",
							name: "custom",
							arguments: [{ label: "Threshold", choices: [], literal: true }],
							defaults: ["123"],
						},
					]
				: [],
		});
		render(
			createElement(StreamAction, {
				step,
				steps,
				session,
				trigger: createRef<HTMLButtonElement>(),
			}),
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Insert filter before/ }),
		);
		expect(discover).toHaveBeenCalledTimes(1);
		if (available) {
			const pick = screen.getByRole("button", { name: "Insert custom filter" });
			expect(screen.queryByLabelText("Threshold")).toBeNull();
			evaluate.mockRejectedValueOnce(Error("Query failed"));
			const user = userEvent.setup();
			await user.click(pick);
			expect((await screen.findByRole("alert")).textContent).toContain(
				"Query failed",
			);
			await user.click(pick);
			expect(session.read().source).toContain("at_least=123");
			expect(evaluate).toHaveBeenCalledTimes(2);
			expect(screen.queryByRole("dialog")).toBeNull();
			session.undo();
			expect(session.read().source).toContain("sum(stations");
		} else {
			expect(screen.getByRole("alert").textContent).toContain(
				"Insert unavailable",
			);
			expect(screen.queryByRole("button", { name: "Insert" })).toBeNull();
		}
	},
);
function NumberCard({ session }: { session: StudioSession }) {
	const calls = useCalls([], session, false, () => {});
	return createElement(
		Calls.Provider,
		{ value: calls },
		createElement(CardArguments, { id: "minimum" }),
	);
}
it("keeps the typed card value for an in-place retry after evaluation fails", async () => {
	const { session, evaluate } = setup();
	const step = session.read().snapshot.steps.find((s) => s.id === "minimum");
	if (!step) throw Error("Expected minimum");
	evaluate.mockRejectedValueOnce(Error("Query failed"));
	const studio = createStudioSession(sourceSession(session));
	render(createElement(NumberCard, { session: studio }));
	const user = userEvent.setup();

	const input = screen.getByLabelText("Value") as HTMLInputElement;
	await user.clear(input);
	await user.type(input, "240{Enter}");
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Query failed",
	);
	expect(input.value).toBe("240");
	expect(document.activeElement).toBe(input);
	let fail!: (error: Error) => void;
	evaluate.mockImplementationOnce(
		() =>
			new Promise<never>((_, reject) => {
				fail = reject;
			}),
	);
	await user.keyboard("{Enter}");
	expect(input.disabled).toBe(true);
	// Browsers take the focus from a disabled field in their next frame, and so does jsdom.
	// Do it here, so that the test does not depend on when that frame comes.
	input.blur();
	await act(async () => fail(Error("Query failed again")));
	expect(document.activeElement).toBe(input);
	await user.keyboard("{Enter}");
	expect(session.read().source).toContain("minimum = 240");
	expect((screen.getByLabelText("Value") as HTMLInputElement).value).toBe(
		"240",
	);
	expect(evaluate).toHaveBeenCalledTimes(3);
});

it("preserves an advertised non-primary replacement through the adapter patch", async () => {
	const { session: original, evaluate } = setup();
	const snapshot = original.read().snapshot;
	const patch = vi.fn(() => snapshot.source.split("total =")[0] ?? "");
	const session = new WorkflowSession(
		{
			...snapshot,
			steps: snapshot.steps.map((step) =>
				step.id === "total"
					? { ...step, replacements: ["busy", "stations"] }
					: step,
			),
		},
		{
			graph: (s) => bikeGraph("sample", s),
			components: () => [],
			planGraphEdit() {
				throw Error("Unexpected bypass");
			},
			patch,
			evaluate,
			close() {},
		},
	);
	const edit = {
		id: "total",
		name: "total",
		stream: { kind: "remove" as const, replacement: "stations" },
	};
	await expect(changeStep(session, edit, { current: 1 })).rejects.toThrow(
		/Workflow changed/,
	);
	expect(patch).not.toHaveBeenCalled();
	const form = { current: 0 };
	evaluate.mockRejectedValueOnce(Error("Query failed"));
	await expect(changeStep(session, edit, form)).rejects.toThrow("Query failed");
	await changeStep(session, edit, form);
	expect(
		session.read().snapshot.steps.some((step) => step.id === "total"),
	).toBe(false);
	expect(patch).toHaveBeenCalledWith(snapshot.source, edit);
});

it.each(["insert", "bypass"])(
	"keeps an unchanged %s open for retry",
	async (kind) => {
		const insert = kind === "insert";
		const { session, evaluate } = setup(
			insert
				? 'stations = sample("Bike trips")\ntotal = sum(stations, column="Trips")'
				: undefined,
		);
		const id = insert ? "total" : "busy";
		const edit = {
			id,
			name: id,
			stream: insert
				? { kind: "insert" as const, argument: "table", value: "200" }
				: { kind: "remove" as const, replacement: "stations" },
		};
		const form = { current: 0 };
		vi.spyOn(session, "commitGraphEdit").mockResolvedValueOnce({
			status: "unchanged",
		});
		await expect(changeStep(session, edit, form)).rejects.toThrow(
			/did not change/,
		);
		expect(evaluate).not.toHaveBeenCalled();
		await changeStep(session, edit, form);
		expect(
			session.read().snapshot.steps.some((step) => step.id === "busy"),
		).toBe(insert);
		expect(evaluate).toHaveBeenCalledTimes(1);
	},
);

it.each(["minimum", "stations"])(
	"keeps the same disabled Number widget during a pending %s rename",
	async (nodeId) => {
		const { session, evaluate } = setup();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const run = evaluate.getMockImplementation();
		if (!run) throw Error("Missing evaluator");
		evaluate.mockImplementationOnce(async (text) => {
			await gate;
			return run(text);
		});
		const studio = createStudioSession(sourceSession(session));
		render(createElement(NumberCard, { session: studio }));
		const field = screen.getByLabelText("Value") as HTMLInputElement;
		let pending: Promise<unknown> | undefined;
		act(() => {
			pending = session.commitGraphEdit({
				graphId: "bike",
				baseRevision: 0,
				commands: [{ kind: "rename", nodeId, name: "changed" }],
			});
		});
		try {
			expect(session.read().status).toBe("pending");
			expect(session.readGraph()).toBeUndefined();
			expect(field.isConnected).toBe(true);
			expect(field.disabled).toBe(true);
			expect(field.value).toBe("200");
		} finally {
			await act(async () => {
				release();
				await pending;
			});
		}
		expect(screen.getByLabelText("Value")).toBe(field);
		expect(field.disabled).toBe(false);
		await act(async () => {
			await session.edit(session.read().source.replace("200", "300"));
		});
		expect(session.read().status).toBe("draft");
		expect(field.isConnected).toBe(true);
		expect(field.disabled).toBe(true);
		expect(field.value).toBe("200");
	},
);
