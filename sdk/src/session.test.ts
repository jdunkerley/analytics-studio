import { expect, it, vi } from "vitest";
import { evaluateBikeTrips } from "./example";
import { WorkflowSession, type WorkflowSnapshot } from "./index";

it("previews without editing and rejects a stale connection after undo", async () => {
	const initial = evaluateBikeTrips(200);
	const next = evaluateBikeTrips(160);
	const session = new WorkflowSession(initial, {
		planConnection: () => ({
			source: next.source,
			description: "new threshold",
		}),
		evaluate: async () => next,
		close: () => {},
	});
	const connection = {
		producer: "minimum",
		to: { stepId: "busy", argument: "at_least" },
	};
	const revision = session.read().revision;
	expect(session.previewConnection(connection, revision)).toBe("new threshold");
	expect(session.canUndo).toBe(false);
	await session.connect(connection, revision);
	expect(session.read().source).toBe(next.source);
	session.undo();
	expect(session.read().source).toBe(initial.source);
	expect(session.canUndo).toBe(false);
	await expect(session.connect(connection, revision)).rejects.toThrow(
		/changed/,
	);
});

function setup(patch?: (source: string) => string) {
	const initial = evaluateBikeTrips(200);
	const pending: Array<{
		resolve: (value: WorkflowSnapshot) => void;
		reject: (error: Error) => void;
	}> = [];
	const close = vi.fn();
	const session = new WorkflowSession(initial, {
		patch,
		close,
		evaluate: () =>
			new Promise((resolve, reject) => pending.push({ resolve, reject })),
	});
	return { session, initial, pending, close };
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
	const { session, pending } = setup((source) => source);
	expect(session.canPatch).toBe(true);
	await session.change({ id: "minimum", name: "minimum" });
	expect(pending).toHaveLength(0);
	for (const [i, n] of [160, 300, 212].entries()) {
		const next = evaluateBikeTrips(n);
		const job = session.edit(next.source);
		expect(session.canUndo || session.canRedo).toBe(false);
		pending[i]?.resolve(next);
		await job;
		await expect(
			session.change({ id: "minimum", name: "n" }),
		).rejects.toThrow();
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
	const { session, initial, pending } = setup(() => "graph");
	const draft = session.edit("next");
	pending[0]?.resolve(evaluateBikeTrips(160));
	await draft;
	session.apply();
	session.undo();
	const job = session.change({ id: "minimum", name: "n" });
	pending[1]?.reject(new Error("Query failed"));
	await expect(job).rejects.toThrow("Query failed");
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
	const { session, pending, initial } = setup(() => "graph");
	const graph = session.change({ id: "minimum", name: "n" });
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
	await graph;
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
it.each(["edit", "discard", "close"] as const)(
	"rejects an append superseded by %s",
	async (action) => {
		const blank = { source: "", steps: [], logs: [] };
		const op = {
			id: "number",
			label: "Number",
			name: "x",
			arguments: [],
			validate: () => undefined,
			append: () => "x <- 42",
		};
		let finish!: (snapshot: WorkflowSnapshot) => void;
		const delayed = new Promise<WorkflowSnapshot>((resolve) => {
			finish = resolve;
		});
		const session = new WorkflowSession(blank, {
			close: vi.fn(),
			operations: () => [op],
			evaluate: async (source) =>
				source === "x <- 42" ? delayed : { ...blank, source },
		});
		const pending = session.append(op, "x", []);
		if (action === "edit") await session.edit("y <- 7");
		else session[action]();
		const latest = session.read();
		finish({ ...blank, source: "x <- 42" });
		await expect(pending).rejects.toThrow(/superseded/);
		expect(session.read()).toBe(latest);
		expect(session.canUndo).toBe(false);
	},
);
it.each(["apply", "undo", "apply and undo"] as const)(
	"reports a committed append when a subscriber calls %s",
	async (action) => {
		const blank = { source: "", steps: [], logs: [] };
		const op = {
			id: "number",
			label: "Number",
			name: "x",
			arguments: [],
			validate: () => undefined,
			append: () => "x <- 42",
		};
		const session = new WorkflowSession(blank, {
			close: vi.fn(),
			operations: () => [op],
			evaluate: async (source) => ({ ...blank, source }),
		});
		const unsubscribe = session.subscribe(() => {
			if (action !== "undo" && session.read().status === "draft")
				session.apply();
			if (action !== "apply" && session.canUndo) session.undo();
		});
		await expect(session.append(op, "x", [])).resolves.toBeUndefined();
		unsubscribe();
		if (action === "apply") {
			expect(session.read().source).toBe("x <- 42");
			expect(session.canUndo).toBe(true);
			session.undo();
		}
		expect(session.read().source).toBe("");
		expect(session.canRedo).toBe(true);
		session.redo();
		expect(session.read().source).toBe("x <- 42");
	},
);
it("keeps reconnect opt-in and commits only current adapter operations", async () => {
	const { session } = setup((s) => s);
	expect(session.canPatch).toBe(true);
	expect(session.canReconnect).toBe(false);
	await expect(
		session.change({
			id: "busy",
			name: "busy",
			reconnect: { argument: "at_least", literal: "300" },
		}),
	).rejects.toThrow("Reconnect unavailable");
	const blank = { source: "", steps: [], logs: [] };
	const op = {
		id: "constant",
		name: "x",
		label: "Constant",
		arguments: [],
		validate: () => undefined,
		append: () => "x <- 42",
	};
	const client = new WorkflowSession(blank, {
		close: vi.fn(),
		operations: (s) =>
			s.source
				? []
				: [{ ...op, id: "other", append: () => "wrong operation" }, op],
		evaluate: async (source) => ({ ...blank, source }),
	});
	await client.append({ ...op, append: () => "wrong" }, "x", []);
	expect(client.read().source).toBe("x <- 42");
	await expect(client.append(op, "x", [])).rejects.toThrow(/unavailable/);
	client.undo();
	expect(client.read().source).toBe("");
});
it("rejects unadvertised stream actions before calling patch", async () => {
	const patch = vi.fn((s: string) => s);
	const { session } = setup(patch);
	await expect(
		session.change({
			id: "busy",
			name: "busy",
			stream: { kind: "remove", replacement: "stations" },
		}),
	).rejects.toThrow("Stream edit unavailable");
	await expect(
		session.change({
			id: "total",
			name: "total",
			stream: { kind: "insert", argument: "table", value: "200" },
		}),
	).rejects.toThrow("Stream edit unavailable");
	expect(patch).not.toHaveBeenCalled();
});
it.each(["edit", "discard", "close"] as const)(
	"rejects a stream change superseded by %s",
	async (action) => {
		const initial = evaluateBikeTrips(200);
		let finish!: (snapshot: WorkflowSnapshot) => void;
		const session = new WorkflowSession(
			{
				...initial,
				steps: initial.steps.map((step) =>
					step.id === "busy" ? { ...step, replacements: ["stations"] } : step,
				),
			},
			{
				patch: () => "removed",
				evaluate: (source) =>
					source === "removed"
						? new Promise((resolve) => {
								finish = resolve;
							})
						: Promise.resolve(initial),
				close: () => {},
			},
		);
		const pending = session.change({
			id: "busy",
			name: "busy",
			stream: { kind: "remove", replacement: "stations" },
		});
		if (action === "edit") await session.edit("new draft");
		else session[action]();
		const latest = session.read();
		finish({ ...initial, source: "removed" });
		await expect(pending).rejects.toThrow(/superseded/);
		expect(session.read()).toBe(latest);
		expect(session.canUndo).toBe(false);
	},
);
