import { expect, it, onTestFinished } from "vitest";
import {
	canEdit,
	type GraphEdit,
	type SessionCore,
	type SessionState,
} from "./index";

/** Backends that connect first can return a promise. */
type Open<T> = () => T | Promise<T>;

/** Rules for every session, including read-only projects. Each call opens a new one. */
export function readingContract(name: string, create: Open<SessionCore>) {
	async function open() {
		const session = await create();
		onTestFinished(() => session.close());
		return session;
	}
	it(`${name}: returns the same state until something changes`, async () => {
		const session = await open();
		expect(session.read()).toBe(session.read());
		expect(session.read().connection).toBe("open");
	});
	it(`${name}: only shows results for the current graph and revision`, async () => {
		const { graph, results } = (await open()).read();
		if (!results) return;
		expect(results.graphId).toBe(graph.graphId);
		expect(results.revision).toBe(graph.revision);
	});
	it(`${name}: agrees with its graph on execution and history`, async () => {
		const { capabilities, graph } = (await open()).read();
		expect(capabilities.execution).toBe(graph.capabilities.execution);
		expect(capabilities.history).toBe(graph.capabilities.history);
	});
	it(`${name}: refuses discovery against another graph or revision`, async () => {
		const session = await open();
		const { graphId, revision } = session.read().graph;
		const context = { kind: "source" } as const;
		for (const stale of [
			{ graphId, revision: revision + 1, context },
			{ graphId: graphId + "-other", revision, context },
		])
			expect(await session.discover(stale)).toEqual({ kind: "conflict" });
	});
	it(`${name}: closes once, stays readable and refuses discovery`, async () => {
		const session = await open();
		const { graph } = session.read();
		session.close();
		session.close();
		expect(session.read().connection).toBe("closed");
		expect(session.read().graph).toBe(graph);
		expect(session.read()).toBe(session.read());
		expect(
			await session.discover({
				graphId: graph.graphId,
				revision: graph.revision,
				context: { kind: "source" },
			}),
		).toEqual({ kind: "conflict" });
	});
}

/** One open project. The suite closes the session when each test ends. */
export interface EditingFixture {
	/** Must open with empty history, so there is nothing to undo or redo. */
	readonly session: SessionCore;
	/** A new edit that succeeds against the current revision. */
	edit(): GraphEdit;
	/** A well-formed edit against the current revision that the backend refuses. */
	refused(): GraphEdit;
	/** A new edit with several commands. Omit if the backend takes one at a time. */
	batch?(): GraphEdit;
	/** Pause the next write until it is released or its evaluation fails. Omit if
	 * the backend applies every edit at once. */
	hold?(): { release(): void; fail(): void };
	/** What a write does when its evaluation fails. `rejects` keeps the document as it was.
	 * `commits` keeps the edit, with diagnostics and no result for the failed steps. */
	readonly failedEvaluation: "rejects" | "commits";
	/** Two valid Code texts that differ from the opened one. Omit without Code, or if
	 * the backend cannot abandon Code that is already running. */
	code?(): readonly [string, string];
	/** How often the session released its backend. Omit if it holds nothing. */
	released?(): number;
}

/** Record what subscribers see during one action. Sessions isolate subscriber
 * errors, so a failed assertion inside the listener would be lost. */
function follow(session: SessionCore) {
	const before = session.read();
	const states: SessionState[] = [];
	const stop = session.subscribe(() => {
		states.push(session.read());
	});
	return () => {
		stop();
		for (const { graph, results } of states)
			if (results) expect(results.revision).toBe(graph.revision);
		// A pending write may be announced first. The change then arrives whole, once and last.
		const waiting = states.slice(0, -1);
		for (const state of waiting) {
			expect(state.graph).toBe(before.graph);
			expect(state.history).toEqual(before.history);
		}
		const last = states.at(-1);
		expect(last).toBe(session.read());
		expect(last?.graph).not.toBe(before.graph);
		expect(last?.history).not.toEqual(before.history);
	};
}
/** Follow one write whose evaluation fails on a backend that commits it anyway. */
function followFailure(session: SessionCore) {
	const before = session.read();
	const checkAnnounced = follow(session);
	let landed = 0;
	const stop = session.subscribe(() => {
		if (session.read().graph !== before.graph) landed++;
	});
	return () => {
		stop();
		checkAnnounced();
		expect(landed).toBe(1);
		const { graph, history, results, diagnostics = [] } = session.read();
		expect(graph.revision).toBe(before.graph.revision + 1);
		expect(history).toEqual({
			position: before.history.position + 1,
			canUndo: true,
			canRedo: false,
		});
		expect(diagnostics).not.toHaveLength(0);
		expect(results).toBeDefined();
		for (const { nodeId, message } of diagnostics) {
			expect(message.trim()).not.toBe("");
			expect(graph.nodes.map((n) => n.id)).toContain(nodeId);
			expect(results?.outputs.map((o) => o.output.nodeId)).not.toContain(
				nodeId,
			);
		}
	};
}
/** Check that nothing was announced and the state object stayed the same. */
function expectNothing(session: SessionCore) {
	const before = session.read();
	let notified = 0;
	const stop = session.subscribe(() => {
		notified++;
	});
	return () => {
		stop();
		expect(notified).toBe(0);
		expect(session.read()).toBe(before);
		return before;
	};
}
async function undoAndRedo(
	session: SessionCore,
	edit: GraphEdit,
	first: SessionState["graph"]["nodes"],
) {
	const { position } = session.read().history;
	expect((await session.commit(edit)).status).toBe("committed");
	const after = session.read().graph.nodes;
	for (const action of ["undo", "redo"] as const) {
		const undone = action === "undo";
		const { revision } = session.read().graph;
		const checkAnnounced = follow(session);
		const result = await session[action]();
		checkAnnounced();
		const state = session.read();
		expect(state.history).toEqual({
			position: undone ? position : position + 1,
			canUndo: !undone,
			canRedo: undone,
		});
		expect(state.graph.revision).toBeGreaterThan(revision);
		expect(state.graph.nodes).toEqual(undone ? first : after);
		expect(result).toMatchObject({
			status: "committed",
			revision: state.graph.revision,
		});
	}
}

/** Rules for every session that accepts graph edits. Each call opens a new one. */
export function editingContract(name: string, create: Open<EditingFixture>) {
	async function open() {
		const fixture = await create();
		onTestFinished(() => fixture.session.close());
		return fixture;
	}
	it(`${name}: publishes one new revision for a committed edit`, async () => {
		const { session, edit } = await open();
		const before = session.read().graph;
		const { position } = session.read().history;
		const checkAnnounced = follow(session);
		const result = await session.commit(edit());
		checkAnnounced();
		const { graph, history } = session.read();
		expect(result).toMatchObject({
			status: "committed",
			revision: graph.revision,
		});
		expect(graph.revision).toBeGreaterThan(before.revision);
		expect(history.position).toBe(position + 1);
	});
	it(`${name}: previews without changing or announcing anything`, async () => {
		const { session, edit, refused } = await open();
		const before = session.read();
		let notified = 0;
		session.subscribe(() => {
			notified++;
		});
		expect((await session.preview(edit())).status).toBe("ready");
		expect((await session.preview(refused())).status).toBe("rejected");
		expect(session.read()).toBe(before);
		expect(notified).toBe(0);
	});
	it(`${name}: undoes and redoes an edit as one step under new revisions`, async () => {
		const { session, edit } = await open();
		const first = session.read().graph.nodes;
		expect(await session.undo()).toEqual({ status: "unchanged" });
		expect(await session.redo()).toEqual({ status: "unchanged" });
		await undoAndRedo(session, edit(), first);
	});
	it(`${name}: undoes and redoes a batch as one step`, async (test) => {
		const { session, batch } = await open();
		if (!batch) return test.skip("This backend takes one command at a time.");
		const edit = batch();
		expect(edit.commands.length).toBeGreaterThan(1);
		await undoAndRedo(session, edit, session.read().graph.nodes);
	});
	it(`${name}: conflicts and stays silent after closing`, async () => {
		const { session, edit } = await open();
		await session.commit(edit());
		const next = edit();
		let notified = 0;
		session.subscribe(() => {
			notified++;
		});
		session.close();
		const { graph } = session.read();
		const conflict = { status: "conflict", revision: graph.revision };
		expect(await session.preview(next)).toEqual(conflict);
		expect(await session.commit(next)).toEqual(conflict);
		expect(await session.undo()).toEqual(conflict);
		expect(await session.redo()).toEqual(conflict);
		expect(session.read().graph).toBe(graph);
		expect(notified).toBe(0);
	});
	it(`${name}: isolates a failing subscriber and honours unsubscribing`, async () => {
		const { session, edit } = await open();
		let notified = 0;
		const failing = session.subscribe(() => {
			throw Error("Subscriber failed.");
		});
		const leave = session.subscribe(() => {
			notified++;
		});
		expect((await session.commit(edit())).status).toBe("committed");
		expect(notified).toBeGreaterThan(0);
		const count = notified;
		failing();
		leave();
		expect((await session.commit(edit())).status).toBe("committed");
		expect(notified).toBe(count);
	});
	it(`${name}: refuses another graph or revision without changing anything`, async () => {
		const { session, edit } = await open();
		const before = session.read();
		const valid = edit();
		for (const stale of [
			{ ...valid, graphId: valid.graphId + "-other" },
			{ ...valid, baseRevision: valid.baseRevision + 1 },
		]) {
			expect((await session.preview(stale)).status).toBe("conflict");
			expect((await session.commit(stale)).status).toBe("conflict");
		}
		expect(session.read()).toBe(before);
	});
	it(`${name}: applies only one of two edits made from the same revision`, async () => {
		const { session, edit } = await open();
		const { position } = session.read().history;
		// Local backends apply at once, so build both edits first.
		const edits = [edit(), edit()];
		const results = await Promise.all(edits.map((e) => session.commit(e)));
		expect(results.map((r) => r.status).sort()).toEqual([
			"committed",
			"conflict",
		]);
		expect(session.read().history.position).toBe(position + 1);
	});
	it(`${name}: refuses an edit resubmitted after it was applied`, async () => {
		const { session, edit } = await open();
		const applied = edit();
		expect((await session.commit(applied)).status).toBe("committed");
		const before = session.read();
		expect((await session.preview(applied)).status).toBe("conflict");
		expect((await session.commit(applied)).status).toBe("conflict");
		expect(session.read()).toBe(before);
	});
	it(`${name}: resolves a refused edit with a reason and keeps the document`, async () => {
		const { session, edit, refused } = await open();
		const first = session.read().graph.nodes;
		await session.commit(edit());
		const { graph, history } = session.read();
		const result = await session.commit(refused());
		if (result.status !== "rejected") throw Error(result.status);
		expect(result.message.trim()).not.toBe("");
		expect(session.read().graph.nodes).toEqual(graph.nodes);
		expect(session.read().history).toEqual(history);
		// A refused edit must not leave a hidden step in front of the real one.
		expect((await session.undo()).status).toBe("committed");
		expect(session.read().graph.nodes).toEqual(first);
		expect(await session.undo()).toEqual({ status: "unchanged" });
	});
	it(`${name}: reports the undo's own revision when a subscriber edits during it`, async () => {
		const { session, edit } = await open();
		await session.commit(edit());
		const { revision } = session.read().graph;
		let nested: Promise<unknown> | undefined;
		session.subscribe(() => {
			if (!nested && !session.read().pending && !session.read().history.canUndo)
				nested = session.commit(edit());
		});
		const result = await session.undo();
		await nested;
		expect(nested).toBeDefined();
		expect(result).toMatchObject({
			status: "committed",
			revision: revision + 1,
		});
	});
	it(`${name}: accepts one write at a time and shows it as pending`, async (test) => {
		const { session, edit, hold } = await open();
		if (!hold) return test.skip("This backend never waits.");
		await session.commit(edit());
		const before = session.read();
		const other = edit();
		const { release } = hold();
		const checkAnnounced = follow(session);
		const write = session.commit(edit());
		const waiting = session.read();
		expect(waiting.pending?.kind).toBe("edit");
		expect(canEdit(waiting)).toBe(false);
		expect(waiting.graph).toBe(before.graph);
		expect(waiting.results).toBe(before.results);
		const conflict = { status: "conflict", revision: before.graph.revision };
		expect(await session.preview(other)).toEqual(conflict);
		expect(await session.commit(other)).toEqual(conflict);
		expect(await session.undo()).toEqual(conflict);
		expect(await session.redo()).toEqual(conflict);
		expect(session.read()).toBe(waiting);
		release();
		expect((await write).status).toBe("committed");
		checkAnnounced();
		expect(session.read().pending).toBeUndefined();
	});
	it(`${name}: keeps the document and history when a write fails`, async (test) => {
		const { session, edit, hold, failedEvaluation } = await open();
		if (!hold) return test.skip("This backend never waits.");
		if (failedEvaluation === "commits")
			return test.skip("This backend commits a failed evaluation.");
		await session.commit(edit());
		await session.undo();
		const before = session.read();
		const change = edit();
		const { fail } = hold();
		const write = session.commit(change);
		fail();
		const result = await write;
		if (result.status !== "rejected") throw Error(result.status);
		expect(result.message.trim()).not.toBe("");
		const after = session.read();
		expect(after.pending).toBeUndefined();
		expect(after.graph.nodes).toEqual(before.graph.nodes);
		expect(after.history).toEqual(before.history);
		expect(after.results?.outputs).toEqual(before.results?.outputs);
		// A revision that moved must be reported, so that a form can retry.
		expect(result.restored ?? before.graph.revision).toBe(after.graph.revision);
		// The same edit can be sent again against the revision that is readable now.
		expect(
			await session.commit({
				...change,
				baseRevision: after.graph.revision,
			}),
		).toMatchObject({ status: "committed" });
	});
	it(`${name}: commits a write whose evaluation failed, until it is undone`, async (test) => {
		const { session, edit, hold, failedEvaluation } = await open();
		if (!hold) return test.skip("This backend never waits.");
		if (failedEvaluation === "rejects")
			return test.skip("This backend rejects a failed evaluation.");
		await session.commit(edit());
		await session.undo();
		const before = session.read();
		const { fail } = hold();
		const checkFailure = followFailure(session);
		const write = session.commit(edit());
		fail();
		expect(await write).toMatchObject({
			status: "committed",
			revision: before.graph.revision + 1,
		});
		checkFailure();
		expect(session.read().graph.nodes).not.toEqual(before.graph.nodes);
		expect((await session.undo()).status).toBe("committed");
		const after = session.read();
		expect(after.graph.nodes).toEqual(before.graph.nodes);
		expect(after.document?.source).toBe(before.document?.source);
		expect(after.results?.outputs).toEqual(before.results?.outputs);
		expect(after.diagnostics ?? []).toEqual([]);
	});
	for (const reply of ["release", "fail"] as const)
		it(`${name}: ignores a reply that arrives after closing (${reply})`, async (test) => {
			const { session, edit, hold } = await open();
			if (!hold) return test.skip("This backend never waits.");
			const { graph } = session.read();
			const held = hold();
			const write = session.commit(edit());
			let notified = 0;
			session.subscribe(() => {
				notified++;
			});
			session.close();
			const closed = session.read();
			expect(closed.pending).toBeUndefined();
			held[reply]();
			expect(await write).toEqual({
				status: "conflict",
				revision: graph.revision,
			});
			expect(session.read()).toBe(closed);
			expect(closed.graph).toBe(graph);
			expect(notified).toBe(0);
		});
	it(`${name}: releases its backend once`, async (test) => {
		const { session, released } = await open();
		if (!released) return test.skip("This backend holds nothing.");
		expect(released()).toBe(0);
		session.close();
		session.close();
		expect(released()).toBe(1);
	});
	for (const reply of ["release", "fail"] as const) {
		it(`${name}: ignores superseded Code whose reply arrives late (${reply})`, async (test) => {
			const { session, hold, code } = await open();
			const { source } = session;
			if (!source || !hold || !code)
				return test.skip("This backend cannot abandon running Code.");
			const [first, second] = code();
			const held = hold();
			source.change(first);
			const superseded = source.submit();
			source.change(second);
			const checkUnchanged = expectNothing(session);
			held[reply]();
			expect(await superseded).toEqual({ status: "superseded" });
			const before = checkUnchanged();
			expect(before.draft?.source).toBe(second);
			// Nothing from the abandoned run may surface with the next one either.
			const next = hold();
			const submitted = source.submit();
			expect(session.read().logs).toEqual(before.logs);
			next.release();
			expect((await submitted).status).toBe("committed");
			expect(session.read().document?.source).toBe(second);
			expect(session.read().history.position).toBe(before.history.position + 1);
		});
		it(`${name}: ignores discarded Code whose reply arrives late (${reply})`, async (test) => {
			const { session, hold, code } = await open();
			const { source } = session;
			if (!source || !hold || !code)
				return test.skip("This backend cannot abandon running Code.");
			const [first] = code();
			const held = hold();
			source.change(first);
			const discarded = source.submit();
			source.discard();
			const checkUnchanged = expectNothing(session);
			held[reply]();
			expect(await discarded).toEqual({ status: "superseded" });
			expect(checkUnchanged().draft).toBeUndefined();
			expect(canEdit(session.read())).toBe(true);
		});
	}
}
