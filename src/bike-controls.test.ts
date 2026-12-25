import {
	createStudioSession,
	type StudioSession,
	sourceSession,
} from "@analytics-studio/sdk";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { expect, it, vi } from "vitest";
import { CardArguments } from "@/features/workflow/arguments";
import { Calls, useCalls } from "@/features/workflow/calls";
import { Outputs } from "@/features/workflow/outputs";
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
