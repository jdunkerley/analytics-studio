import { createStudioSession } from "@analytics-studio/sdk";
import { lenientBackend } from "@analytics-studio/sdk/lenient-backend";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { button, card, settle } from "@/test/canvas";
import { Workflow } from "./workflow";

/** A backend that nothing in the app knows. It supplies a `SessionCore` and no more. */
function open() {
	const { session: core, hold } = lenientBackend();
	const session = createStudioSession(core);
	render(<Workflow session={session} />);
	fireEvent.click(button("Inspector"));
	return { session, hold };
}
const inspector = () =>
	screen.getByRole("complementary", { name: "Inspector" });
async function setExpression(name: string, value: string) {
	fireEvent.click(button(`Change expression for ${name}`));
	const field = screen.getByLabelText<HTMLInputElement>("Expression");
	fireEvent.change(field, { target: { value } });
	await act(async () => field.form?.requestSubmit());
}
it("shows why a step failed on its card and in the Inspector until it is undone", async () => {
	const { session, hold } = open();
	const { fail } = hold();
	await setExpression("a", "broken");
	// The last result stays in sight while the edit runs.
	act(() => card("a").focus());
	expect(inspector().textContent).toContain("1 · Stale");
	await act(async () => fail());
	await settle();
	expect(session.read().document?.source).toBe("a = broken\nb = 2");
	const reason = "Cannot evaluate a.";
	// The backend also marks the step as blocked. Its own reason says more.
	expect(card("a").textContent).toContain(reason);
	expect(card("a").textContent).not.toMatch(/Missing|unavailable/);
	expect(inspector().textContent).toBe(`abroken${reason}`);
	// The step that did not fail keeps its result.
	expect(card("b").querySelector(".step-result")?.textContent).toBe("2");
	act(() => card("b").focus());
	expect(inspector().textContent).toBe("b22");
	await act(async () => {
		await session.undo();
	});
	expect(screen.queryByText(reason)).toBeNull();
	act(() => card("a").focus());
	expect(inspector().textContent).toBe("a11");
});
it("keeps a reason that belongs to the document while Code is a draft", async () => {
	const { session, hold } = open();
	const { fail } = hold();
	await setExpression("a", "broken");
	await act(async () => fail());
	act(() => session.source?.change("a = 3\nb = 2"));
	expect(card("a").textContent).toContain("Cannot evaluate a.");
	expect(screen.queryByRole("alert")).toBeNull();
});
it("edits a backend that supplies only the session core", async () => {
	const { session } = open();
	await setExpression("b", "7");
	await settle();
	expect(card("b").querySelector(".step-result")?.textContent).toBe("7");
	expect(session.read().history.canUndo).toBe(true);
});
