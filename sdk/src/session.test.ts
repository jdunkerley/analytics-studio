import { expect, it, vi } from "vitest";
import { evaluateBikeTrips } from "./example";
import { WorkflowSession, type WorkflowSnapshot } from "./index";

function setup() {
	const initial = evaluateBikeTrips(200);
	const pending: Array<{
		resolve: (value: WorkflowSnapshot) => void;
		reject: (error: Error) => void;
	}> = [];
	const close = vi.fn();
	const session = new WorkflowSession(initial, {
		close,
		evaluate: () =>
			new Promise((resolve, reject) => pending.push({ resolve, reject })),
	});
	return { session, initial, pending, close };
}
it("restores exact applied text even when an adapter normalizes it", async () => {
	const { session, pending, initial } = setup();
	const source = `# preserve spacing  \n${initial.source}`;
	const draft = session.edit(source);
	pending[0]?.resolve(initial);
	await draft;
	session.apply();
	const late = session.edit("unfinished");
	await session.edit(source);
	pending[1]?.resolve(evaluateBikeTrips(300));
	await late;
	expect(session.read()).toMatchObject({
		source,
		status: "applied",
		snapshot: { source },
	});
	expect(pending).toHaveLength(2);
});
it("ignores late successes and failures after a newer draft is applied", async () => {
	const { session, pending } = setup();
	const next = evaluateBikeTrips(160);
	const first = session.edit("incomplete");
	const second = session.edit("old");
	const third = session.edit(next.source);
	session.apply();
	expect(session.read().status).toBe("pending");
	pending[2]?.resolve(next);
	await third;
	expect(session.read().status).toBe("draft");
	session.apply();
	pending[1]?.resolve(evaluateBikeTrips(300));
	pending[0]?.reject(new Error("late"));
	await Promise.all([first, second]);
	expect(session.read()).toEqual({
		revision: 3,
		logs: next.logs,
		source: next.source,
		snapshot: next,
		status: "applied",
	});
});
it("retains the last valid draft on error and invalidates replies on discard and close", async () => {
	const { session, pending, initial, close } = setup();
	const next = evaluateBikeTrips(160);
	const draft = session.edit(next.source);
	pending[0]?.resolve(next);
	await draft;
	const broken = session.edit("bad");
	pending[1]?.reject(new Error("Line 1"));
	await broken;
	expect(session.read()).toMatchObject({
		source: "bad",
		snapshot: next,
		status: "invalid",
		diagnostic: "Line 1",
	});
	const late = session.edit("late");
	session.discard();
	pending[2]?.resolve(next);
	await late;
	expect(session.read()).toMatchObject({
		snapshot: initial,
		logs: ["Revision 2 failed · Line 1"],
		source: initial.source,
		status: "applied",
	});
	const last = session.edit("last");
	const before = session.read();
	session.close();
	session.close();
	pending[3]?.resolve(next);
	await last;
	expect(session.read()).toBe(before);
	expect(close).toHaveBeenCalledTimes(1);
});
