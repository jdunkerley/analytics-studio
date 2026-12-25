import { expect, it, onTestFinished, vi } from "vitest";
import { evaluateBikeTrips } from "./example";
import type { IncompleteCalls } from "./incomplete-calls";
import {
	type ComponentDescriptor,
	canEdit,
	createStudioSession,
	type EditResult,
	type GraphCommand,
	readOnlySession,
	type SessionCore,
	type SessionState,
	StructuredGraph,
	structuredSession,
} from "./index";
import { editingContract, readingContract } from "./session-contract";
import { notifySubscribers } from "./subscribers";

const take: ComponentDescriptor = {
	key: "take",
	label: "Take",
	name: "take",
	category: "Rows",
	aliases: [],
	result: "Table",
	arguments: [{ label: "count", choices: [] }],
	defaults: [""],
};
/** A Structured project whose session tests can watch and replace parts of. */
function open(patch: (core: SessionCore) => Partial<SessionCore> = () => ({})) {
	const graph = StructuredGraph.create("structured");
	const core = structuredSession(graph);
	const session = createStudioSession({ ...core, ...patch(core) });
	onTestFinished(() => session.close());
	const commit = (...commands: GraphCommand[]) => {
		const { graphId, revision } = session.read().graph;
		return session.commit({ graphId, baseRevision: revision, commands });
	};
	let count = 0;
	const add = () =>
		commit({
			kind: "create",
			operationId: "number",
			name: "n" + ++count,
			values: ["1"],
		});
	return { session, core, commit, add, graph };
}

readingContract("Studio over read-only", () =>
	createStudioSession(readOnlySession("trips", evaluateBikeTrips(200))),
);
readingContract("Studio over Structured", () => open().session);
editingContract("Studio over Structured", async () => {
	const graph = StructuredGraph.create("structured");
	await graph.commitGraphEdit({
		graphId: "structured",
		baseRevision: 0,
		commands: [
			{ kind: "create", operationId: "number", name: "limit", values: ["1"] },
		],
	});
	// Opened from its file, so there is nothing to undo.
	const session = createStudioSession(
		structuredSession(StructuredGraph.open(graph.save())),
	);
	const [card] = session.read().graph.nodes;
	let count = 0;
	const request = (...commands: GraphCommand[]) => {
		const { graphId, revision } = session.read().graph;
		return { graphId, baseRevision: revision, commands };
	};
	const create = (): GraphCommand => ({
		kind: "create",
		operationId: "number",
		name: "added" + ++count,
		values: ["1"],
	});
	return {
		session,
		failedEvaluation: "rejects",
		edit: () => request(create()),
		refused: () =>
			request({ kind: "rename", nodeId: "missing", name: "other" }),
		batch: () => request(create(), create()),
		cards: {
			session,
			change: () => session.calls.change(card?.id ?? "", 0, "2"),
		},
	};
});

it("publishes the calls with the rest of the state and once for each change", async () => {
	const { session } = open();
	const seen: number[] = [];
	session.subscribe(() => seen.push(session.read().calls.drafts.length));
	await session.calls.start(take);
	expect(seen).toEqual([1]);
	expect(session.read()).toBe(session.read());
	expect(session.read().history).toEqual({
		position: 0,
		canUndo: true,
		canRedo: false,
	});
});
it("takes waiting calls and confirmed edits back in the order they were made", async () => {
	const { session, add } = open();
	session.calls.hold();
	const drafts = () => session.read().calls.drafts.length;
	const nodes = () => session.read().graph.nodes.length;
	await session.calls.start(take);
	await add();
	expect([drafts(), nodes()]).toEqual([1, 1]);

	expect((await session.undo()).status).toBe("committed");
	expect([drafts(), nodes()]).toEqual([1, 0]);
	expect((await session.undo()).status).toBe("committed");
	expect([drafts(), nodes()]).toEqual([0, 0]);
	expect(session.read().history).toMatchObject({
		canUndo: false,
		canRedo: true,
	});
	expect(await session.undo()).toEqual({ status: "unchanged" });

	expect((await session.redo()).status).toBe("committed");
	expect([drafts(), nodes()]).toEqual([1, 0]);
	expect((await session.redo()).status).toBe("committed");
	expect([drafts(), nodes()]).toEqual([1, 1]);
	expect(await session.redo()).toEqual({ status: "unchanged" });
});
/** A confirmed edit and then a waiting call, both undone. The first redo is refused. */
async function openRefusedRedo() {
	let fail = true;
	const opened = open((core) => ({
		redo: async () => {
			if (!fail) return core.redo();
			fail = false;
			return { status: "rejected", message: "Engine busy." };
		},
	}));
	const { session, add } = opened;
	await add();
	await session.calls.start(take);
	await session.undo();
	await session.undo();
	expect((await session.redo()).status).toBe("rejected");
	return opened;
}
it("redoes the edit and then the call when a refused redo is tried again", async () => {
	const { session } = await openRefusedRedo();
	expect((await session.redo()).status).toBe("committed");
	expect(session.read().graph.nodes).toHaveLength(1);
	expect((await session.redo()).status).toBe("committed");
	expect(session.read().calls.drafts).toHaveLength(1);
});
it("forgets an undone call when a new edit follows a refused redo", async () => {
	const { session, add } = await openRefusedRedo();
	await add();
	expect(session.read().calls.removed).toEqual([]);
});
it.each([
	["undo", true],
	["redo", true],
	["undo", false],
	["redo", false],
] as const)(
	"keeps an undone call when %s is refused because a redo is running (shown=%s)",
	async (second, shown) => {
		let finish = () => {};
		let running: SessionState | undefined;
		const { session, add } = open((core) => ({
			// A backend can check something else before it shows that it is busy.
			read: () => (shown && running) || core.read(),
			async redo() {
				if (running) return { status: "conflict", revision: 0 };
				running = { ...core.read(), pending: { kind: "history" } };
				await new Promise<void>((done) => {
					finish = done;
				});
				running = undefined;
				return core.redo();
			},
			undo: async () =>
				running ? { status: "conflict", revision: 0 } : core.undo(),
		}));
		await add();
		await session.calls.start(take);
		await session.undo();
		await session.undo();
		const first = session.redo();
		expect((await session[second]()).status).toBe("conflict");
		finish();
		expect((await first).status).toBe("committed");
		expect(session.read().calls.removed).toHaveLength(1);
		expect(session.read().history.canRedo).toBe(true);
	},
);
it("keeps an undone call when a subscriber redoes as soon as a redo is refused", async () => {
	const answers: (() => void)[] = [];
	const listeners = new Set<() => void>();
	let running: SessionState | undefined;
	const { session, add } = open((core) => ({
		read: () => running ?? core.read(),
		subscribe(listener) {
			const leave = core.subscribe(listener);
			listeners.add(listener);
			return () => {
				leave();
				listeners.delete(listener);
			};
		},
		async redo() {
			const refuse = !answers.length;
			running = { ...core.read(), pending: { kind: "history" } };
			notifySubscribers(listeners);
			await new Promise<void>((done) => {
				answers.push(done);
			});
			running = undefined;
			if (!refuse) return core.redo();
			notifySubscribers(listeners);
			return { status: "rejected", message: "Engine busy." };
		},
	}));
	await add();
	await session.calls.start(take);
	await session.undo();
	await session.undo();
	const first = session.redo();
	let second: ReturnType<typeof session.redo> | undefined;
	const leave = session.subscribe(() => {
		if (canEdit(session.read())) second ??= session.redo();
	});
	answers[0]?.();
	expect((await first).status).toBe("rejected");
	leave();
	answers[1]?.();
	expect((await second)?.status).toBe("committed");
	expect(session.read().calls.removed).toHaveLength(1);
	expect(session.read().history.canRedo).toBe(true);
});
it("keeps an undone call when two redos overlap on a backend that is slow to show the first", async () => {
	let arrive = () => {};
	let running = false;
	const { session, add } = open((core) => ({
		async redo() {
			// It answers for itself before anything in its state shows the step.
			if (running) return { status: "conflict", revision: 0 };
			running = true;
			await new Promise<void>((done) => {
				arrive = done;
			});
			running = false;
			return core.redo();
		},
	}));
	await add();
	await session.calls.start(take);
	await session.undo();
	await session.undo();
	const first = session.redo();
	expect(session.read().pending).toBeUndefined();
	expect((await session.redo()).status).toBe("conflict");
	arrive();
	expect((await first).status).toBe("committed");
	expect(session.read().calls.removed).toHaveLength(1);
	expect((await session.redo()).status).toBe("committed");
	expect(session.read().calls.drafts).toHaveLength(1);
});
it("drops an undone call when a new edit lands before a redo is refused", async () => {
	const answers: (() => void)[] = [];
	const { session, add } = open(() => ({
		async redo() {
			await new Promise<void>((done) => {
				answers.push(done);
			});
			return { status: "rejected", message: "Engine busy." };
		},
	}));
	const kept = await session.calls.start(take);
	await add();
	await session.calls.start(take);
	await session.undo();
	await session.undo();
	const redo = session.redo();
	await add();
	// This waits to know what the edit replaced, and may not bring any of that back.
	const again = session.redo();
	expect(session.read().calls.drafts.map((c) => c.id)).toEqual([kept]);
	// Taken away after the edit landed, so the edit did not replace it.
	session.calls.discard(kept);
	for (const answer of answers) answer();
	expect((await redo).status).toBe("rejected");
	expect((await again).status).toBe("committed");
	expect(session.read().calls.drafts.map((c) => c.id)).toEqual([kept]);
	expect(session.read().calls.removed).toEqual([]);
	expect(session.read().graph.nodes).toHaveLength(1);
});
it("keeps an undone call when two redos before it overlap and both land", async () => {
	const answers: (() => void)[] = [];
	const { session, add } = open((core) => ({
		async redo() {
			await new Promise<void>((done) => {
				answers.push(done);
			});
			return core.redo();
		},
	}));
	await add();
	await add();
	await session.calls.start(take);
	for (let i = 0; i < 3; i++) await session.undo();
	const redos = [session.redo(), session.redo()];
	for (const answer of answers) answer();
	for (const redo of redos) expect((await redo).status).toBe("committed");
	expect(session.read().graph.nodes).toHaveLength(2);
	expect(session.read().calls.removed).toHaveLength(1);
	expect((await session.redo()).status).toBe("committed");
	expect(session.read().calls.drafts).toHaveLength(1);
});
it("keeps an undone call when the first of two redos lands alone", async () => {
	const answers: (() => void)[] = [];
	const { session, add } = open((core) => ({
		async redo() {
			const first = !answers.length;
			await new Promise<void>((done) => {
				answers.push(done);
			});
			return first ? core.redo() : { status: "conflict", revision: 0 };
		},
	}));
	await add();
	await session.calls.start(take);
	await session.undo();
	await session.undo();
	const [first, second] = [session.redo(), session.redo()];
	answers[1]?.();
	expect((await second).status).toBe("conflict");
	answers[0]?.();
	expect((await first).status).toBe("committed");
	expect(session.read().calls.removed).toHaveLength(1);
});
/** An edit, then a waiting call, then another edit, all undone. */
async function undoneAroundCall(
	patch?: (core: SessionCore) => Partial<SessionCore>,
) {
	const { session, add } = open(patch);
	await add();
	await session.calls.start(take);
	await add();
	for (let i = 0; i < 3; i++) await session.undo();
	/** Confirmed edits and waiting calls that are back. */
	const back = () => {
		const { graph, calls } = session.read();
		return [graph.nodes.length, calls.drafts.length];
	};
	expect(back()).toEqual([0, 0]);
	return { session, back };
}
it("redoes a call between two edits in order when two redos overlap", async () => {
	const { session, back } = await undoneAroundCall();
	const redos = [session.redo(), session.redo()];
	for (const redo of redos) expect((await redo).status).toBe("committed");
	expect(back()).toEqual([1, 1]);
	expect((await session.redo()).status).toBe("committed");
	expect(back()).toEqual([2, 1]);
});
it.each([
	["redo redo undo undo", [0, 0]],
	["redo redo undo", [1, 0]],
	["redo redo redo undo undo", [1, 0]],
	["redo undo redo redo undo redo", [1, 1]],
	["redo redo redo undo redo", [2, 1]],
] as const)("takes %s in the order of the calls", async (steps, expected) => {
	async function take(wait: boolean) {
		const { session, back } = await undoneAroundCall();
		const taken: Promise<EditResult>[] = [];
		for (const action of steps.split(" ") as ("undo" | "redo")[]) {
			const step = session[action]();
			taken.push(step);
			if (wait) await step;
		}
		const results = await Promise.all(taken);
		return { back: back(), results: results.map((r) => r.status) };
	}
	const alone = await take(true);
	expect(alone.back).toEqual(expected);
	expect(await take(false)).toEqual(alone);
});
it("waits for a step that has to wait, also when that one then runs", async () => {
	let answer = () => {};
	const { session, back } = await undoneAroundCall((core) => ({
		async redo() {
			const result = await core.redo();
			await new Promise<void>((done) => {
				answer = done;
			});
			return result;
		},
	}));
	const steps = [session.redo(), session.redo(), session.redo()];
	steps.push(session.undo());
	await vi.waitFor(() => expect(back()).toEqual([1, 0]));
	answer();
	// The third step runs now. The undo after it stays behind it.
	await vi.waitFor(() => expect(back()).toEqual([2, 1]));
	answer();
	for (const step of steps) expect((await step).status).toBe("committed");
	expect(back()).toEqual([1, 1]);
	expect((await session.undo()).status).toBe("committed");
	expect(back()).toEqual([1, 0]);
});
it("keeps a redo waiting while another step forward is still unexplained", async () => {
	const answers: (() => void)[] = [];
	// This backend takes a second redo before the first has answered.
	const { session, add } = open((core) => ({
		async redo() {
			await undefined;
			const result = await core.redo();
			await new Promise<void>((done) => answers.push(done));
			return result;
		},
	}));
	await add();
	await add();
	await session.calls.start(take);
	for (let i = 0; i < 3; i++) await session.undo();
	const running = [session.redo(), session.redo()];
	await vi.waitFor(() => expect(answers).toHaveLength(2));
	expect(session.read().graph.nodes).toHaveLength(2);
	let settled = false;
	const last = session.redo().then((result) => {
		settled = true;
		return result;
	});
	answers[0]?.();
	await running[0];
	for (let i = 0; i < 20; i++) await undefined;
	expect(settled).toBe(false);
	expect(session.read().calls.drafts).toEqual([]);
	answers[1]?.();
	expect((await last).status).toBe("committed");
	expect(session.read().calls.drafts).toHaveLength(1);
});
it("refuses steps that wait when the session closes, without waiting for the answer", async () => {
	const { session, back } = await undoneAroundCall((core) => ({
		async redo() {
			const result = await core.redo();
			if (result.status !== "committed") return result;
			return new Promise<never>(() => {});
		},
	}));
	void session.redo();
	await vi.waitFor(() => expect(back()).toEqual([1, 0]));
	const waiting = [session.redo(), session.undo(), session.redo()];
	session.close();
	const { revision } = session.read().graph;
	for (const step of waiting)
		expect(await step).toEqual({ status: "conflict", revision });
	expect(back()).toEqual([1, 0]);
});
it("refuses steps behind one that the backend never answers when the session closes", async () => {
	let answer = () => {};
	let answered = 0;
	const { session, back } = await undoneAroundCall((core) => ({
		async redo() {
			const result = await core.redo();
			if (result.status !== "committed") return result;
			if (answered++) return new Promise<never>(() => {});
			await new Promise<void>((done) => {
				answer = done;
			});
			return result;
		},
	}));
	const steps = [session.redo(), session.redo()];
	void session.redo();
	const behind = [session.undo(), session.redo(), session.undo()];
	await vi.waitFor(() => expect(back()).toEqual([1, 0]));
	answer();
	for (const step of steps) expect((await step).status).toBe("committed");
	await vi.waitFor(() => expect(back()).toEqual([2, 1]));
	session.close();
	const { revision } = session.read().graph;
	for (const step of behind)
		expect(await step).toEqual({ status: "conflict", revision });
	expect(back()).toEqual([2, 1]);
});
it("keeps that order when a redo has landed and its answer comes later", async () => {
	let answer = () => {};
	const { session, back } = await undoneAroundCall((core) => ({
		async redo() {
			const result = await core.redo();
			await new Promise<void>((done) => {
				answer = done;
			});
			return result;
		},
	}));
	const redos = [session.redo()];
	await vi.waitFor(() => expect(back()).toEqual([1, 0]));
	redos.push(session.redo());
	answer();
	for (const redo of redos) expect((await redo).status).toBe("committed");
	expect(back()).toEqual([1, 1]);
	const last = session.redo();
	await vi.waitFor(() => expect(back()).toEqual([2, 1]));
	answer();
	expect((await last).status).toBe("committed");
});
it("keeps that order when the backend refuses a redo while another is on its way", async () => {
	let arrive = () => {};
	let running = false;
	const { session, back } = await undoneAroundCall((core) => ({
		async redo() {
			if (running) return { status: "conflict", revision: 0 };
			running = true;
			await new Promise<void>((done) => {
				arrive = done;
			});
			running = false;
			return core.redo();
		},
	}));
	const first = session.redo();
	expect((await session.redo()).status).toBe("conflict");
	arrive();
	expect((await first).status).toBe("committed");
	expect((await session.redo()).status).toBe("committed");
	expect(back()).toEqual([1, 1]);
});
it("restores a call for a subscriber that redoes on hearing of the edit before it", async () => {
	const { session, back } = await undoneAroundCall();
	let again: ReturnType<typeof session.redo> | undefined;
	const leave = session.subscribe(() => {
		again ??= session.redo();
	});
	await session.redo();
	leave();
	expect((await again)?.status).toBe("committed");
	expect(back()).toEqual([1, 1]);
});
it("forgets a redo that failed without an answer", async () => {
	let fail = true;
	const { session, add } = open((core) => ({
		async redo() {
			if (!fail) return core.redo();
			fail = false;
			throw Error("Engine gone.");
		},
	}));
	await add();
	await session.calls.start(take);
	await session.undo();
	await session.undo();
	await expect(session.redo()).rejects.toThrow("Engine gone.");
	// Nothing is being redone, so this edit is new and replaces what was undone.
	await add();
	expect(session.read().calls.removed).toEqual([]);
});
it("leaves calls alone when the session does not accept edits", async () => {
	let blocked = false;
	const { session } = open((core) => {
		const state = { ...core.read(), connection: "lost" as const };
		return {
			read: () => (blocked ? state : core.read()),
			undo: async () => ({ status: "rejected", message: "Connection lost." }),
		};
	});
	await session.calls.start(take);
	blocked = true;
	expect((await session.undo()).status).toBe("rejected");
	expect(session.read().calls.drafts).toHaveLength(1);
});
it("refuses undo while a call is running", async () => {
	let finish = () => {};
	const { session } = open((core) => ({
		commit: async (edit) => {
			await new Promise<void>((done) => {
				finish = done;
			});
			return core.commit(edit);
		},
	}));
	const id = session.calls.start({
		...take,
		key: "number",
		defaults: ["1"],
	});
	expect(session.read().calls.pending).toBeDefined();
	expect(await session.undo()).toEqual({ status: "conflict", revision: 0 });
	finish();
	expect(await id).toBe(session.read().graph.nodes[0]?.id);
	expect(canEdit(session.read())).toBe(true);
});
it("offers the backend's live choices", async () => {
	const form = { choices: [], encode: () => undefined };
	const { session } = open(() => ({
		controls: async () => ({ kind: "controls", arguments: [] }),
		argumentForm: () => form,
	}));
	const query = {
		graphId: "structured",
		revision: 0,
		context: { kind: "append", producer: { nodeId: "n", portId: "out" } },
		controls: { key: "take", feeds: [] },
	} as const;
	expect(await session.controls?.(query)).toEqual({
		kind: "controls",
		arguments: [],
	});
	expect(session.argumentForm?.({ kind: "text" }, "")).toBe(form);
	expect(open().session).not.toHaveProperty("controls");
});
it("tells nobody about its calls after closing", async () => {
	let answer = () => {};
	const { session } = open(() => ({
		commit: () =>
			new Promise((resolve) => {
				answer = () => resolve({ status: "rejected", message: "Too late." });
			}),
	}));
	// The actions are the object that announces the calls, although their type hides it.
	const calls = session.calls as IncompleteCalls;
	let heard = 0;
	calls.subscribe(() => heard++);
	const running = session.calls.start({ ...take, defaults: ["1"] });
	expect(heard).toBeGreaterThan(0);
	expect(session.read().calls.pending).toBeDefined();
	session.close();
	heard = 0;
	calls.subscribe(() => heard++);
	answer();
	await running;
	expect(heard).toBe(0);
	expect(session.read().calls).toMatchObject({
		pending: undefined,
		drafts: [],
	});
});
it("changes nothing after closing, whatever the calls were waiting for", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const discover = vi.fn(async () => ({
		kind: "unavailable" as const,
		message: "Loading.",
		retryable: true,
	}));
	const { session, add } = open(() => ({ discover }));
	await session.calls.start(take);
	await add();
	await vi.advanceTimersByTimeAsync(0);
	expect(discover).toHaveBeenCalledTimes(1);
	session.close();
	const closed = session.read();
	expect(closed.calls.drafts).toHaveLength(1);
	await vi.advanceTimersByTimeAsync(5000);
	expect(discover).toHaveBeenCalledTimes(1);
	session.calls.discard(closed.calls.drafts[0]?.id ?? "");
	await session.calls.start(take);
	expect(session.read()).toBe(closed);
});
it("gives up calls and Code for good when the user discards them", async () => {
	const discard = vi.fn();
	const { session, commit } = open(() => ({
		source: {
			submitDelay: 0,
			change() {},
			submit: async () => ({ status: "unchanged" }),
			discard,
		},
	}));
	// Queued calls would run as soon as no draft holds them back.
	discard.mockImplementation(() =>
		expect(session.read().calls.drafts).toEqual([]),
	);
	await commit({ kind: "create", operationId: "table", name: "t", values: [] });
	await session.calls.start(take);
	await session.calls.start(take);
	await session.undo();
	expect(session.read().calls).toMatchObject({
		drafts: [{}],
		removed: [{}],
	});
	session.discard();
	expect(discard).toHaveBeenCalledOnce();
	expect(session.read().calls).toMatchObject({ drafts: [], removed: [] });
	expect(session.read().history).toMatchObject({
		canUndo: true,
		canRedo: false,
	});
	expect(await session.redo()).toEqual({ status: "unchanged" });
	expect((await session.undo()).status).toBe("committed");
	expect(session.read().graph.nodes).toEqual([]);
});
it("closes a backend that it cannot present, because nobody else could", () => {
	const core = structuredSession(StructuredGraph.create("structured"));
	const close = vi.spyOn(core, "close");
	const state = core.read();
	// Nothing checks the reply of a server. This card has arguments but no list of inputs.
	const card = { id: "a", name: "a", outputs: [], parameters: {} };
	const graph = { ...state.graph, nodes: [card] } as never;
	expect(() =>
		createStudioSession(
			Object.assign(core, { read: () => ({ ...state, graph }) }),
		),
	).toThrow();
	expect(close).toHaveBeenCalledOnce();
});
it("passes on the files of a project that has them", () => {
	const files = { storageKey: "saved" } as never;
	expect(open(() => ({ files })).session.files).toBe(files);
	expect(open().session).not.toHaveProperty("files");
});
it("drops a queued call but not the running one when both have to be discarded", async () => {
	const answers: ((result: EditResult) => void)[] = [];
	const sent: string[] = [];
	let blocked: Partial<SessionState> = {};
	let state: SessionState | undefined;
	const listeners = new Set<() => void>();
	const publish = (patch: Partial<SessionState>) => {
		blocked = { ...blocked, ...patch };
		state = undefined;
		notifySubscribers(listeners);
	};
	const { session } = open((core) => ({
		read: () => {
			state ??= { ...core.read(), ...blocked };
			return state;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		commit(edit) {
			const [command] = edit.commands;
			if (command?.kind === "create") sent.push(command.name);
			publish({ pending: { kind: "edit" } });
			return new Promise((resolve) => answers.push(resolve));
		},
		source: {
			submitDelay: 0,
			change: (source) =>
				publish({ draft: { source, baseRevision: 0, status: "editing" } }),
			submit: async () => ({ status: "unchanged" }),
			discard: () => publish({ draft: undefined }),
		},
	}));
	const release = session.calls.hold();
	const waiting = await session.calls.start(take);
	const removed = await session.calls.start(take);
	session.calls.discard(removed);
	const running = session.calls.start({ ...take, defaults: ["1"] });
	session.source?.change("typed");
	expect(session.read().calls.drafts).toHaveLength(2);
	session.discard();
	release();
	expect(session.read().draft).toBeUndefined();
	const { drafts, removed: kept, pending } = session.read().calls;
	expect(kept).toEqual([]);
	expect(drafts.map((c) => c.id)).toEqual([pending]);
	expect(pending).not.toBe(waiting);
	// It goes on, and a refusal still has to be explained.
	publish({ pending: undefined });
	answers[0]?.({ status: "rejected", message: "Not now." });
	await running;
	expect(session.read().calls.drafts).toMatchObject([
		{ id: pending, error: "Not now." },
	]);
	expect(sent).toHaveLength(1);
});
it("gives the reason why it cannot present a backend that does not close either", () => {
	const core = structuredSession(StructuredGraph.create("structured"));
	const failing = {
		...core,
		read: () => {
			throw Error("No graph.");
		},
		close: () => {
			throw Error("Worker gone.");
		},
	};
	expect(() => createStudioSession(failing)).toThrow("No graph.");
});
