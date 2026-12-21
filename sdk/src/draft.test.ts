import { expect, it, vi } from "vitest";
import { DraftSession } from "./draft";

it("publishes the write receipt before a later host sync", async () => {
	const before = { steps: [], logs: [], source: "x" };
	const snapshot = { ...before, source: "confirmed y" };
	const editor = new DraftSession(
		{ applySource: async () => ({ snapshot, revision: 4 }) },
		before,
		2,
	);
	const applied: string[] = [];
	editor.subscribe(() => {
		const state = editor.read();
		if (state.status === "applied")
			applied.push(state.revision + ":" + state.source);
	});
	editor.change("y");
	await editor.apply();
	expect(applied).toEqual(["4:confirmed y"]);
	editor.sync(before, 2);
	editor.sync(snapshot, 4);
	expect(applied).toEqual(["4:confirmed y"]);
});

it("publishes draft, pending, rejection and discard against the original revision", async () => {
	const snapshot = { steps: [], logs: [], source: "x" };
	const applySource = vi.fn().mockRejectedValue(Error("Invalid"));
	const session = new DraftSession({ applySource }, snapshot, 2);
	const statuses: string[] = [];
	session.subscribe(() => statuses.push(session.read().status));
	session.change("y");
	await session.apply();
	expect(applySource).toHaveBeenCalledWith("y", 2);
	expect(session.read().diagnostic).toBe("Invalid");
	session.sync(snapshot, 3);
	expect(session.read().revision).toBe(2);
	session.change("x");
	expect(session.read().revision).toBe(3);
	expect(statuses).toEqual(["draft", "pending", "invalid", "applied"]);
});
