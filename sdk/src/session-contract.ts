import { expect, it } from "vitest";
import type { GraphEdit, SessionCore } from "./index";

/** Rules for every session, including read-only projects. Each call opens a new one. */
export function readingContract(name: string, open: () => SessionCore) {
	it(`${name}: returns the same state until something changes`, () => {
		const session = open();
		expect(session.read()).toBe(session.read());
		expect(session.read().connection).toBe("open");
	});
	it(`${name}: only shows results for the current graph and revision`, () => {
		const { graph, results } = open().read();
		if (!results) return;
		expect(results.graphId).toBe(graph.graphId);
		expect(results.revision).toBe(graph.revision);
	});
	it(`${name}: refuses discovery against another graph or revision`, async () => {
		const session = open();
		const { graphId, revision } = session.read().graph;
		const context = { kind: "source" } as const;
		for (const stale of [
			{ graphId, revision: revision + 1, context },
			{ graphId: graphId + "-other", revision, context },
		])
			expect(await session.discover(stale)).toEqual({ kind: "conflict" });
	});
	it(`${name}: closes once, stays readable and refuses discovery`, async () => {
		const session = open();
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

export interface EditingFixture {
	readonly session: SessionCore;
	/** A new edit that succeeds against the current revision. */
	edit(): GraphEdit;
	/** A well-formed edit against the current revision that the backend refuses. */
	refused(): GraphEdit;
}

/** Rules for every session that accepts graph edits. Each call opens a new one. */
export function editingContract(name: string, open: () => EditingFixture) {
	it(`${name}: publishes one new revision for a committed edit`, async () => {
		const { session, edit } = open();
		const before = session.read().graph;
		const seen: unknown[] = [];
		session.subscribe(() => {
			const { graph, results } = session.read();
			if (graph !== before) seen.push(graph);
			if (results) expect(results.revision).toBe(graph.revision);
		});
		const result = await session.commit(edit());
		const { graph } = session.read();
		expect(result).toMatchObject({
			status: "committed",
			revision: graph.revision,
		});
		expect(graph.revision).toBeGreaterThan(before.revision);
		expect(seen).toEqual([graph]);
	});
	it(`${name}: previews without changing or announcing anything`, async () => {
		const { session, edit, refused } = open();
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
	it(`${name}: undoes and redoes a batch as one step under new revisions`, async () => {
		const { session, edit } = open();
		const nodes = () => session.read().graph.nodes;
		const first = nodes();
		expect(await session.undo()).toEqual({ status: "unchanged" });
		expect(await session.redo()).toEqual({ status: "unchanged" });
		const one = edit();
		const batch = {
			...one,
			commands: [...one.commands, ...edit().commands],
		};
		expect((await session.commit(batch)).status).toBe("committed");
		const after = nodes();
		const position = session.read().history.position;
		for (const [action, expected] of [
			["undo", first],
			["redo", after],
		] as const) {
			const { revision } = session.read().graph;
			const result = await session[action]();
			expect(session.read().graph.revision).toBeGreaterThan(revision);
			expect(result).toMatchObject({
				status: "committed",
				revision: session.read().graph.revision,
			});
			expect(nodes()).toEqual(expected);
			expect(session.read().history).toEqual({
				position: action === "undo" ? position - 1 : position,
				canUndo: action === "redo",
				canRedo: action === "undo",
			});
		}
	});
	it(`${name}: conflicts and stays silent after closing`, async () => {
		const { session, edit } = open();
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
		const { session, edit } = open();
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
		const { session, edit } = open();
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
		const { session, edit } = open();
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
	it(`${name}: resolves a refused edit with a reason and keeps the document`, async () => {
		const { session, edit, refused } = open();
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
		const { session, edit } = open();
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
}
