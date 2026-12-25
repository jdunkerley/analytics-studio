import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { button, settle } from "@/test/canvas";
import { openBike } from "@/test/real-sessions";
import { entries, renderStudio } from "@/test/studio";

const reason =
	"A change is still running. Switch projects once it has finished.";
const name = () => document.querySelector(".project-name")?.textContent;
/** Bike on show, with a rename that is still running. */
async function openBusy() {
	const { session, hold } = openBike();
	const { original, bike } = entries(async () => session);
	const { choose } = await renderStudio([original, bike]);
	await choose(bike);
	const { release } = hold();
	fireEvent.click(button("Rename minimum"));
	const field = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(field, { target: { value: "limit" } });
	await act(async () => field.form?.requestSubmit());
	return {
		choose: () => choose(original),
		stay: () => choose(bike),
		finish: async () => {
			await act(async () => release());
			await settle();
		},
	};
}

it("says why it does not switch projects while a change runs", async () => {
	const { choose, stay, finish } = await openBusy();
	const region = document.querySelector("[aria-live=polite]");
	// A screen reader only announces what changes in a region that is there already.
	expect(region?.textContent).toBe("");
	await stay();
	expect(region?.textContent).toBe("");
	await choose();
	expect(name()).toBe("Filtered bike trips");
	expect(region?.textContent).toBe(reason);
	const first = region?.firstChild;
	await choose();
	// The same words are only announced again as something new.
	expect(region?.textContent).toBe(reason);
	expect(region?.firstChild).not.toBe(first);
	await finish();
	await choose();
	expect(name()).toBe("Bike trips");
	expect(region?.textContent).toBe("");
});
it("takes that away after a while", async () => {
	const { choose, finish } = await openBusy();
	vi.useFakeTimers();
	onTestFinished(() => {
		vi.useRealTimers();
	});
	await choose();
	act(() => void vi.advanceTimersByTime(5000));
	expect(screen.getByText(reason)).toBeTruthy();
	act(() => void vi.advanceTimersByTime(5000));
	expect(screen.queryByText(reason)).toBeNull();
	vi.useRealTimers();
	await finish();
});
it("says nothing more once the user has decided to stay", async () => {
	const { session } = openBike();
	const { original, bike } = entries(async () => session);
	const { choose } = await renderStudio([original, bike]);
	await choose(bike);
	fireEvent.click(button("Rename minimum"));
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
	onTestFinished(() => confirm.mockRestore());
	await choose(original);
	expect(confirm).toHaveBeenCalledOnce();
	expect(name()).toBe("Filtered bike trips");
	expect(screen.queryByText(reason)).toBeNull();
});
