import { expect, it, vi } from "vitest";
import { evaluateBikeTrips } from "./example";
import { stepGraph, WorkflowSession, type WorkflowSnapshot } from "./index";

function setup() {
	const initial = evaluateBikeTrips(200);
	const pending: Array<{
		resolve: (value: WorkflowSnapshot) => void;
		reject: (error: Error) => void;
	}> = [];
	const close = vi.fn();
	const session = new WorkflowSession(initial, {
		graph: (doc) => stepGraph("g", doc, { history: true }),
		planGraphEdit: () => ({
			source: "graph",
			description: "Edit",
			affected: ["minimum"],
		}),
		close,
		evaluate: () =>
			new Promise((resolve, reject) => pending.push({ resolve, reject })),
	});
	/** Edit a card. The planner puts "graph" in place of the source. */
	const edit = () =>
		session.commitGraphEdit({
			graphId: "g",
			baseRevision: session.read().revision,
			commands: [{ kind: "rename", nodeId: "minimum", name: "n" }],
		});
	return { session, initial, pending, close, edit };
}
it.each([
	["removed to existing", { minimum: "stations" }, true],
	["existing to new", { minimum: "limit", fresh: "minimum" }, true],
	["replacement", { fresh: "minimum" }, true],
	["unrelated addition and removal", { fresh: "limit" }, false],
] as const)("checks name reuse across IDs: %s", async (_, names, ambiguous) => {
	const { session, initial, pending } = setup();
	const job = session.edit("changed");
	pending[0]?.resolve({
		...initial,
		steps: Object.entries(names).map(([id, name]) => ({
			id,
			name,
			expression: "1",
			result: { kind: "scalar" as const, value: 1 },
		})),
	});
	await job;
	expect(session.ambiguousRenames.length > 0).toBe(ambiguous);
	session.apply();
	expect(session.read().status).toBe(ambiguous ? "draft" : "applied");
	if (ambiguous) session.apply(true);
	expect(session.read().status).toBe("applied");
});
it("validates ranges against submitted text even if the adapter trims it", async () => {
	const { session, pending, initial } = setup();
	for (const offset of [0, 2]) {
		const source = `  160${offset ? " " : ""}`;
		const job = session.edit(source);
		pending[offset / 2]?.resolve({
			...initial,
			source: "160",
			steps: [
				{
					id: "n",
					name: "n",
					result: { kind: "scalar", value: 160 },
					expression: "160",
					range: { from: offset, to: offset + 3 },
				},
			],
		});
		await job;
		expect(session.read().status).toBe(offset ? "draft" : "invalid");
	}
});
it("blocks history during drafts and clears redo on a new commit", async () => {
	const { session, pending, edit } = setup();
	for (const [i, n] of [160, 300, 212].entries()) {
		const next = evaluateBikeTrips(n);
		const job = session.edit(next.source);
		expect(session.canUndo || session.canRedo).toBe(false);
		pending[i]?.resolve(next);
		await job;
		expect((await edit()).status).toBe("conflict");
		expect(session.canUndo || session.canRedo).toBe(false);
		session.apply();
		if (n === 300) {
			session.undo();
			expect(session.canRedo).toBe(true);
		}
	}
	expect(session.canRedo).toBe(false);
	const invalid = session.edit("bad");
	pending[3]?.reject(new Error("bad"));
	await invalid;
	expect(session.canUndo).toBe(false);
});
it("rejects a failed card update without committing it or losing redo", async () => {
	const { session, initial, pending, edit } = setup();
	const draft = session.edit("next");
	pending[0]?.resolve(evaluateBikeTrips(160));
	await draft;
	session.apply();
	session.undo();
	const job = edit();
	pending[1]?.reject(new Error("Query failed"));
	expect(await job).toMatchObject({
		status: "rejected",
		message: "Query failed",
	});
	expect(session.read()).toMatchObject({
		status: "applied",
		source: initial.source,
		snapshot: initial,
		logs: [expect.stringContaining("Query failed")],
	});
	expect(session.canUndo).toBe(false);
	expect(session.canRedo).toBe(true);
});
it("requires confirmation for a swap and ignores a superseded graph edit", async () => {
	const { session, pending, initial, edit } = setup();
	const graph = edit();
	const code = session.edit("swap");
	pending[1]?.resolve({
		...initial,
		steps: initial.steps.map((step) => ({
			...step,
			name:
				step.name === "minimum"
					? "stations"
					: step.name === "stations"
						? "minimum"
						: step.name,
		})),
	});
	await code;
	pending[0]?.resolve(initial);
	expect((await graph).status).toBe("conflict");
	session.apply();
	expect(session.read().status).toBe("draft");
	expect(session.ambiguousRenames).toHaveLength(2);
	session.apply(true);
	expect(session.read().status).toBe("applied");
	session.undo();
	expect(session.read().source).toBe(initial.source);
});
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
it("reports a card edit as committed even if a subscriber undoes it at once", async () => {
	const { session, pending, initial, edit } = setup();
	const unsubscribe = session.subscribe(() => {
		if (session.canUndo) session.undo();
	});
	const job = edit();
	pending[0]?.resolve(evaluateBikeTrips(160));
	expect(await job).toMatchObject({ status: "committed", revision: 1 });
	unsubscribe();
	expect(session.read().source).toBe(initial.source);
	expect(session.canUndo).toBe(false);
	session.redo();
	expect(session.read().source).toBe("graph");
});
