import { WorkflowSession, type WorkflowSnapshot } from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, createRef } from "react";
import { expect, it, vi } from "vitest";
import {
	appendStep,
	changeStep,
	graphChoices,
	pickerOptions,
	submit,
} from "@/features/workflow/graph-edit";
import { Outputs } from "@/features/workflow/outputs";
import { StepEdit } from "@/features/workflow/step-edit";
import { StreamAction } from "@/features/workflow/stream-action";
import { planBikeEdit } from "./bike-edits";
import { bikeGraph } from "./bike-graph";
import {
	bikeComponents,
	bikeOperations,
	describeBikeComponents,
} from "./bike-operations";
import { parseBikeSource } from "./bike-source";
import { bikeSteps } from "./bike-steps";

function setup(source = evaluateBikeTrips(200).source) {
	const table = evaluateBikeTrips(200).steps[0]?.result;
	function snapshot(text: string): WorkflowSnapshot {
		if (!table) throw Error("No sample");
		return {
			source: text,
			logs: [],
			steps: bikeSteps(parseBikeSource(text)).map((step) => ({
				...step,
				result:
					step.result.kind === "table" ? table : { kind: "scalar", value: 0 },
			})),
		};
	}
	const evaluate = vi.fn(async (text: string) => snapshot(text));
	const session = new WorkflowSession(snapshot(source), {
		graph: (s) => bikeGraph("sample", s),
		components: (s, c) => describeBikeComponents(s, c, true),
		operations: bikeOperations,
		planConnection() {
			throw Error("Legacy path");
		},
		patch: (s) => s,
		planGraphEdit: (s, c) => planBikeEdit(s, c, true),
		evaluate,
		close() {},
	});
	const discover = vi.spyOn(session, "discover");
	return { session, discover, evaluate };
}

it("discovers one batch for a wire and commits its previewed command only at the original revision", async () => {
	const { session, evaluate, discover } = setup();
	const choices = graphChoices(session, { producer: "stations" });
	expect(discover).toHaveBeenCalledTimes(1);
	const sum = choices.find((c) => c.connection.to.stepId === "total");
	if (!sum?.valid) throw Error("Expected a compatible sum");
	expect(choices.some((c) => !c.valid && c.description)).toBe(true);
	expect(evaluate).not.toHaveBeenCalled();
	await submit(session, sum.edit);
	expect(session.read().source).toContain("sum(stations");
	session.undo();
	await expect(submit(session, sum.edit)).rejects.toThrow(/Workflow changed/);
	expect(evaluate).toHaveBeenCalledTimes(1);
});

it("uses source and append descriptors and rejects stale menu and card submissions", async () => {
	const { session, discover, evaluate } = setup("");
	const source = pickerOptions(session, session.operations ?? []).find(
		(op) => op.component?.key === "bike.trips",
	);
	if (!source) throw Error("Expected a source");
	expect(discover).toHaveBeenCalledTimes(1);
	await appendStep(session, source, "stations", [], { current: 0 });
	const revision = session.read().revision;
	discover.mockClear();
	const operations = pickerOptions(session, session.operations ?? []);
	expect(discover.mock.calls.map(([q]) => q.context.kind).sort()).toEqual([
		"append",
		"source",
	]);
	const sum = operations.find((op) => op.component?.key === "bike.sum");
	if (!sum) throw Error("Expected Sum");
	await changeStep(
		session,
		{ id: "stations", name: "allStations" },
		{ current: revision },
	);
	await expect(
		appendStep(session, sum, "total", ["Trips"], { current: revision }),
	).rejects.toThrow(/Workflow changed/);
	await expect(
		changeStep(session, { id: "stations", name: "old" }, { current: revision }),
	).rejects.toThrow(/Workflow changed/);
	expect(evaluate).toHaveBeenCalledTimes(2);
	expect(session.read().source).toContain("allStations = ");
});

it("lets only the submitting form retry a rejected evaluation", async () => {
	const { session, evaluate } = setup();
	const form = { current: 0 };
	const edit = { id: "minimum", name: "minimum", value: "201" };
	evaluate.mockRejectedValueOnce(Error("Query failed"));
	await expect(changeStep(session, edit, form)).rejects.toThrow("Query failed");
	expect(form.current).toBe(1);
	await expect(changeStep(session, edit, { current: 0 })).rejects.toThrow(
		"Workflow changed",
	);
	await changeStep(session, { ...edit, value: "202" }, form);
	expect(session.read().source).toContain("minimum = 202");
	expect(evaluate).toHaveBeenCalledTimes(2);
	session.undo();
	expect(session.read().source).toBe(evaluateBikeTrips(200).source);
});
it("does not refresh a form when a pending submission is discarded", async () => {
	const { session } = setup();
	const form = { current: 0 };
	const edit = { id: "minimum", name: "minimum", value: "201" };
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
it("requests one target batch for a pointer click on a connected output", async () => {
	const { session, discover } = setup();
	const steps = session.read().snapshot.steps;
	const step = steps.find((s) => s.id === "minimum");
	if (!step) throw Error("Expected minimum");
	render(
		createElement(
			"div",
			{ className: "canvas" },
			createElement(Outputs, { session, step, steps }),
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
		const { session, discover } = setup();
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
		if (available)
			expect(
				(screen.getByLabelText("Threshold") as HTMLInputElement).value,
			).toBe("123");
		else {
			expect(screen.getByRole("alert").textContent).toContain(
				"Insert unavailable",
			);
			expect(screen.queryByRole("button", { name: "Insert" })).toBeNull();
		}
	},
);
it("keeps the typed card value for an in-place retry after evaluation fails", async () => {
	const { session, evaluate } = setup();
	const step = session.read().snapshot.steps.find((s) => s.id === "minimum");
	if (!step) throw Error("Expected minimum");
	evaluate.mockRejectedValueOnce(Error("Query failed"));
	render(createElement(StepEdit, { session, step, field: "expression" }));
	const user = userEvent.setup();
	await user.click(
		screen.getByRole("button", { name: "Change expression for minimum" }),
	);
	const input = screen.getByLabelText("Value") as HTMLInputElement;
	await user.clear(input);
	await user.type(input, "240{Enter}");
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Query failed",
	);
	expect(input.value).toBe("240");
	await user.clear(input);
	await user.type(input, "241{Enter}");
	expect(session.read().source).toContain("minimum = 241");
	expect(screen.queryByLabelText("Value")).toBeNull();
	expect(evaluate).toHaveBeenCalledTimes(2);
});
