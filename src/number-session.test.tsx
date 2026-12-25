import {
	createStudioSession,
	type GraphCommand,
	type SessionCore,
} from "@analytics-studio/sdk";
import {
	editingContract,
	readingContract,
} from "@analytics-studio/sdk/session-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { button, card, settle, stubDialogs } from "@/test/canvas";
import { numberSession } from "@/test/number-session";
import { renderStudio } from "@/test/studio";

// The steps that sdk/README.md gives for a new backend, taken for one that nothing in the
// app knows.

let count = 0;
const create = (): GraphCommand => ({
	kind: "create",
	operationId: "number",
	name: `number${++count}`,
	values: ["1"],
});
function fixture(session: SessionCore) {
	const edit = (...commands: GraphCommand[]) => {
		const { graphId, revision } = session.read().graph;
		return { graphId, baseRevision: revision, commands };
	};
	return {
		session,
		failedEvaluation: "rejects" as const,
		edit: () => edit(create()),
		refused: () => edit({ kind: "delete", nodeIds: ["absent"] }),
		batch: () => edit(create(), create()),
	};
}
readingContract("Numbers", () => numberSession("numbers"));
editingContract("Numbers", () => fixture(numberSession("numbers")));
editingContract("Numbers in Studio", () =>
	fixture(createStudioSession(numberSession("numbers"))),
);
// The suite cannot choose a value itself, so the fixture supplies the edit.
editingContract("Numbers without a default", () => {
	const session = numberSession("numbers");
	const { edit, ...rest } = fixture({
		...session,
		async discover(request) {
			const found = await session.discover(request);
			return found.kind === "components"
				? {
						...found,
						components: found.components.map((c) => ({ ...c, defaults: [""] })),
					}
				: found;
		},
	});
	return { ...rest, edit, create: edit };
});

const press = (name: string) =>
	act(async () => {
		fireEvent.click(button(name));
		await settle();
	});
it("adds, edits, renames and deletes on the shared canvas, with undo", async () => {
	stubDialogs();
	await renderStudio([
		{
			label: "Numbers",
			open: async () => createStudioSession(numberSession("numbers")),
		},
	]);
	await press("Add source");
	await press("Number");
	expect(document.activeElement).toBe(card("number"));
	const value = () =>
		within(card("number")).getByLabelText<HTMLInputElement>("value");
	async function enter(text: string) {
		fireEvent.change(value(), { target: { value: text } });
		fireEvent.keyDown(value(), { key: "Enter" });
		fireEvent.blur(value());
		await settle();
	}
	await enter("-1");
	expect(within(card("number")).getByRole("alert").textContent).toBe(
		"Enter a whole number.",
	);
	await enter("7");
	expect(value().value).toBe("7");

	await press("Rename number");
	const name = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(name, { target: { value: "limit" } });
	await act(async () => name.form?.requestSubmit());
	await settle();
	act(() => card("limit").focus());
	fireEvent.keyDown(card("limit"), { key: "Delete" });
	await settle();
	expect(screen.queryByRole("article")).toBeNull();
	await press("Undo");
	await press("Undo");
	expect(value().value).toBe("7");

	// It offers no Code, wires or files, so the app shows no controls for them.
	for (const absent of ["Code", "Logs", "Open Project", "Add step from number"])
		expect(screen.queryByRole("button", { name: absent })).toBeNull();
	await press("Inspector");
	expect(
		screen.getByRole("complementary", { name: "Inspector" }).textContent,
	).toMatch(/no results/i);
});
