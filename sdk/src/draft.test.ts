import { expect, it, vi } from "vitest";
import { DraftSession, SourceConflict } from "./draft";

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

it.each(["x", "z"])(
	"keeps pending edits including a revert to %s",
	async (latest) => {
		const before = { source: "x", steps: [], logs: [] };
		const writer = vi.fn(async (source: string, revision: number) => ({
			snapshot: { ...before, source },
			revision: revision + 1,
		}));
		const session = new DraftSession({ applySource: writer }, before, 1);
		session.change("y");
		const pending = session.apply();
		session.change(latest);
		await session.apply();
		await pending;
		expect(session.read()).toMatchObject({
			source: latest,
			status: "draft",
			revision: 2,
		});
		await session.apply();
		expect(writer.mock.calls).toEqual([
			["y", 1],
			[latest, 2],
		]);
	},
);
it("keeps a correction typed before the failed write returns", async () => {
	const writer = vi.fn().mockRejectedValue(Error("Invalid"));
	const session = new DraftSession(
		{ applySource: writer },
		{ source: "x", steps: [], logs: [] },
		1,
	);
	session.change("bad");
	const pending = session.apply();
	session.change("fixed");
	await pending;
	expect(session.read()).toMatchObject({
		source: "fixed",
		status: "draft",
		revision: 1,
	});
});
it("cancels unsent changes during execution", async () => {
	const writer = vi.fn(async (source: string) => ({
		snapshot: { source, steps: [], logs: [] },
		revision: 2,
	}));
	const editor = new DraftSession(
		{ applySource: writer },
		{ source: "x", steps: [], logs: [] },
		1,
	);
	editor.change("y");
	const pending = editor.apply();
	editor.change("z");
	editor.discard();
	await pending;
	expect(editor.read()).toMatchObject({ status: "applied", source: "y" });
});
it("stops queued execution on a revision conflict", async () => {
	const editor = new DraftSession(
		{
			applySource: async () => {
				throw new SourceConflict("stale");
			},
		},
		{ source: "x", steps: [], logs: [] },
		1,
	);
	editor.change("y");
	const pending = editor.apply();
	editor.change("z");
	await pending;
	expect(editor.read()).toMatchObject({
		status: "invalid",
		source: "z",
		diagnostic: "stale",
	});
	editor.discard();
	expect(editor.read()).toMatchObject({
		status: "invalid",
		source: "x",
		diagnostic: expect.stringContaining("Reopen"),
	});
	editor.change("zz");
	expect(editor.read().status).toBe("invalid");
});

it("does not rebase queued text over a newer host revision", async () => {
	const snapshot = { steps: [], logs: [], source: "x" };
	const applySource = vi.fn(async () => ({
		snapshot: { ...snapshot, source: "y" },
		revision: 2,
	}));
	const editor = new DraftSession({ applySource }, snapshot, 1);
	editor.change("y");
	const pending = editor.apply();
	editor.change("z");
	editor.sync({ ...snapshot, source: "other" }, 3);
	await pending;
	expect(editor.read()).toMatchObject({
		status: "invalid",
		source: "z",
		diagnostic: expect.stringContaining("Reopen"),
	});
	await editor.apply();
	expect(applySource).toHaveBeenCalledOnce();
	editor.discard();
	expect(editor.read().source).toBe("other");
});
