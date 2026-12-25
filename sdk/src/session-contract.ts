import { expect, it, onTestFinished } from "vitest";
import {
	type ComponentDescriptor,
	canEdit,
	createStudioSession,
	type DiscoveryContext,
	type EditPreview,
	type GraphCommand,
	type GraphEdit,
	type GraphNode,
	type GraphSnapshot,
	missingArguments,
	type SessionCore,
	type SessionState,
	type StepDiagnostic,
	type StudioSession,
	startCall,
} from "./index";

/** Backends that connect first can return a promise. */
type Open<T> = () => T | Promise<T>;

/** Ask what could be added to the graph that is readable now. */
function discoverSources(session: SessionCore) {
	const { graphId, revision } = session.read().graph;
	return session.discover({ graphId, revision, context: { kind: "source" } });
}
/** A component whose input nothing fills in, so that a call of it is never sent. */
const incomplete: ComponentDescriptor = {
	key: "contract-incomplete",
	label: "Incomplete",
	name: "incomplete",
	category: "Contract",
	aliases: [],
	result: "Table",
	arguments: [{ label: "input", choices: [] }],
	defaults: [""],
};
/** Check that nothing is discovered while edits are blocked, whatever is asked. */
async function expectNoDiscovery(session: SessionCore) {
	const { graphId, revision, nodes } = session.read().graph;
	const node = nodes.find((n) => n.outputs.length);
	const port = node?.outputs[0];
	if (!node || !port) throw Error("Expected a graph with an output.");
	const producer = { nodeId: node.id, portId: port.id };
	for (const context of [
		{ kind: "source" },
		{ kind: "append", producer },
		{ kind: "targets", producer },
		{ kind: "actions", nodeId: node.id },
		...nodes.flatMap((n) =>
			n.inputs.slice(0, 1).map((p) => ({
				kind: "sources" as const,
				target: { nodeId: n.id, portId: p.id },
			})),
		),
	] as const)
		expect(await session.discover({ graphId, revision, context })).toEqual({
			kind: "conflict",
		});
}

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
	it(`${name}: refuses live choices against another graph or revision and after closing`, async (test) => {
		const session = await open();
		const { graph, authorized } = session.read();
		const producer = graph.nodes.flatMap(({ id, outputs }) =>
			outputs.map((port) => ({ nodeId: id, portId: port.id })),
		)[0];
		if (!session.controls || !producer)
			return test.skip("This backend looks up no live choices.");
		const query = (revision: number, graphId = graph.graphId) => ({
			graphId,
			revision,
			context: { kind: "append" as const, producer },
			controls: { key: "any", feeds: [] },
		});
		for (const stale of [
			query(graph.revision + 1),
			query(graph.revision, graph.graphId + "-other"),
		])
			expect(await session.controls(stale)).toEqual({ kind: "conflict" });
		// Knowing that a query is stale must not lead to a question about running code.
		expect(session.read().authorized).toBe(authorized);
		session.close();
		expect(await session.controls(query(graph.revision))).toEqual({
			kind: "conflict",
		});
	});
	it(`${name}: says which output each component is added to`, async () => {
		const session = await open();
		const { graphId, revision, nodes } = session.read().graph;
		const outputs = nodes.flatMap(({ id, outputs }) =>
			outputs.map((port) => ({ nodeId: id, portId: port.id })),
		);
		for (const producer of outputs) {
			const context = { kind: "append", producer } as const;
			const found = await session.discover({ graphId, revision, context });
			if (found.kind !== "components") continue;
			for (const component of found.components)
				expect(component.producer).toEqual(producer);
		}
		const found = await discoverSources(session);
		if (found.kind !== "components") return;
		for (const { producer } of found.components)
			if (producer) expect(outputs).toContainEqual(producer);
	});
	it(`${name}: offers for a card and an input only what it can do`, async () => {
		const session = await open();
		const { graph, capabilities } = session.read();
		const { graphId, revision } = graph;
		const ask = (context: DiscoveryContext) =>
			session.discover({ graphId, revision, context });
		/** A choice that is ready has to be accepted as it is. */
		async function agrees(command: GraphCommand, preview: EditPreview) {
			const edit = { graphId, baseRevision: revision, commands: [command] };
			if (preview.status === "ready")
				expect((await session.preview(edit)).status).toBe("ready");
		}
		for (const { id: nodeId, inputs } of graph.nodes) {
			const actions = await ask({ kind: "actions", nodeId });
			if (actions.kind === "actions")
				for (const { command, preview } of actions.choices) {
					expect(capabilities[command.kind]).toBeDefined();
					await agrees(command, preview);
				}
			else expect(actions.kind).toBe("unavailable");
			for (const { id: portId, insertable } of inputs) {
				const target = { nodeId, portId };
				const sources = await ask({ kind: "sources", target });
				if (sources.kind === "sources") {
					expect(capabilities.connect).toBeDefined();
					for (const choice of sources.choices) {
						expect(choice.target).toEqual(target);
						await agrees(choice.command, choice.preview);
					}
				} else expect(sources.kind).toBe("unavailable");
				if (!insertable) continue;
				expect(capabilities.insert).toBeDefined();
				const steps = await ask({ kind: "insert", target });
				if (steps.kind !== "components") throw Error(steps.kind);
				expect(steps.components).not.toHaveLength(0);
				for (const {
					key: operationId,
					defaults,
					unavailable,
				} of steps.components)
					if (!unavailable)
						await agrees(
							{ kind: "insert", target, operationId, values: defaults },
							{ status: "ready", description: "", affected: [] },
						);
			}
		}
	});
	it(`${name}: resolves discovery that is under way when the session closes`, async () => {
		const session = await open();
		const { graphId, revision } = session.read().graph;
		const context = { kind: "source" } as const;
		const query = session.discover({ graphId, revision, context });
		session.close();
		// A local backend may have answered already. Nothing was lost, so nothing may reject.
		await expect(query).resolves.toHaveProperty("kind");
		expect(session.read().connection).toBe("closed");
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
	/** A new edit with one `create` command. Supply it if every component needs a value from
	 * the user. Otherwise the suite finds a component that needs none. */
	create?(): GraphEdit;
	/** Pause the next write until it is released or its evaluation fails. Omit if
	 * the backend applies every edit at once. */
	hold?(): { release(): void; fail(): void };
	/** What a write does when its evaluation fails. `rejects` keeps the document as it was.
	 * `commits` keeps the edit, with diagnostics and no result for the failed steps.
	 * The suite can only check this declaration when the fixture supplies `hold`. */
	readonly failedEvaluation: "rejects" | "commits";
	/** Two valid Code texts that differ from the opened one. Omit without editable Code. */
	code?(): readonly [string, string];
	/** Newer text or a discard abandons Code that is already running. Omit if such a
	 * run still changes the project when it succeeds. */
	readonly abandonsCode?: boolean;
	/** End the connection so that the reply to the write under way never arrives, and the
	 * backend may still save it. Omit if that cannot happen. A backend that supplies this
	 * cannot say what became of a write that `close` interrupts either. */
	lose?(): void;
	/** The session itself if it adds incomplete calls, and a new value for an argument of
	 * a confirmed card. Omit for a backend's own session. */
	readonly cards?: {
		readonly session: StudioSession;
		change(): Promise<string>;
	};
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
/** Steps that a write changed or that failed, and every step that uses one of them. */
function affected(
	before: GraphSnapshot,
	after: GraphSnapshot,
	diagnostics: readonly StepDiagnostic[],
) {
	const touched = new Set(diagnostics.map((d) => d.nodeId));
	// Only what a step computes counts. Its controls can be refreshed by any edit.
	const work = ({ expression, inputs }: GraphNode) =>
		JSON.stringify([expression, inputs.map((i) => [i.id, i.binding])]);
	const previous = new Map(before.nodes.map((n) => [n.id, work(n)]));
	for (const node of after.nodes) {
		if (previous.get(node.id) !== work(node)) touched.add(node.id);
		previous.delete(node.id);
	}
	for (const removed of previous.keys()) touched.add(removed);
	// Iterating a set also visits what is added on the way.
	for (const id of touched)
		for (const node of after.nodes)
			if (
				node.inputs.some(
					({ binding }) =>
						binding.kind === "connection" && binding.source.nodeId === id,
				)
			)
				touched.add(node.id);
	return touched;
}
/** Check that one write landed although its evaluation failed, and says why.
 * Exported for the suite's own tests. */
export function expectFailure(session: SessionCore, before: SessionState) {
	const { graph, history, results, diagnostics = [] } = session.read();
	expect(graph.revision).toBe(before.graph.revision + 1);
	expect(history).toEqual({
		position: before.history.position + 1,
		canUndo: true,
		canRedo: false,
	});
	expect(diagnostics).not.toHaveLength(0);
	for (const { nodeId, message } of diagnostics) {
		expect(message.trim()).not.toBe("");
		expect(graph.nodes.map((n) => n.id)).toContain(nodeId);
		expect(results?.outputs.map((o) => o.output.nodeId)).not.toContain(nodeId);
	}
	// Every other step still shows what it did. With none to keep, results may be absent.
	const touched = affected(before.graph, graph, diagnostics);
	// Moving a step changes the order of the list, not what the step did.
	const kept = ({ results }: SessionState) =>
		(results?.outputs ?? [])
			.filter((o) => !touched.has(o.output.nodeId))
			.map((o) => ({
				...o,
				key: JSON.stringify([o.output.nodeId, o.output.portId]),
			}))
			.sort((a, b) => (a.key < b.key ? -1 : 1));
	expect(kept(session.read())).toEqual(kept(before));
}
/** Check that a refused write left the document as it was. Exported for the suite's own
 * tests. */
export function expectKept(after: SessionState, before: SessionState) {
	expect(after.graph.nodes).toEqual(before.graph.nodes);
	expect(after.history).toEqual(before.history);
	expect(after.results?.outputs).toEqual(before.results?.outputs);
	expect(after.diagnostics ?? []).toEqual(before.diagnostics ?? []);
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
		expectFailure(session, before);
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

/** The nodes that a command is about. A new one has no ID yet. */
function named(command: GraphCommand): readonly string[] {
	switch (command.kind) {
		case "create":
			return [];
		case "setInput":
		case "insert":
			return [command.target.nodeId];
		case "swapInputs":
			return [command.first.nodeId, command.second.nodeId];
		case "delete":
		case "bypass":
			return command.nodeIds;
		case "move":
			// The card at the new place gets another source.
			return [command.nodeId, command.target.nodeId];
		default:
			return [command.nodeId];
	}
}
/** Commit an edit, and check that its answer names the nodes that it created and removed, and
 * those that its commands name and that it changed. An adapter may name others as well, such as
 * those that changed with them. The check does not ask that each of those changed. Exported for the suite's own tests. */
export async function commitNamed(session: SessionCore, edit: GraphEdit) {
	const read = () =>
		new Map(
			session.read().graph.nodes.map((n) => [n.id, JSON.stringify(n)] as const),
		);
	const before = read();
	const result = await session.commit(edit);
	if (result.status !== "committed") throw Error(JSON.stringify(result));
	const after = read();
	const created = [...after.keys()].filter((id) => !before.has(id));
	const removed = [...before.keys()].filter((id) => !after.has(id));
	const changed = edit.commands
		.flatMap(named)
		.filter((id) => before.get(id) !== after.get(id));
	expect(result.affected).toEqual(
		expect.arrayContaining([...created, ...removed, ...changed]),
	);
	for (const id of result.affected)
		expect([...before.keys(), ...after.keys()]).toContain(id);
	return { affected: result.affected, created };
}
/** A component that can be added now without a value from the user. None if every available one
 * needs a value. Throws if there is none available at all. */
async function complete(session: SessionCore) {
	const { graphId, revision, nodes } = session.read().graph;
	const refused = new Set<string>();
	let offered = 0;
	let available = 0;
	for (const context of [
		{ kind: "source" } as const,
		...nodes.flatMap(({ id, outputs }) =>
			outputs.map((port) => ({
				kind: "append" as const,
				producer: { nodeId: id, portId: port.id },
			})),
		),
	]) {
		const found = await session.discover({ graphId, revision, context });
		if (found.kind !== "components") {
			refused.add(found.kind);
			continue;
		}
		for (const component of found.components) {
			offered++;
			if (component.unavailable) continue;
			available++;
			const { name, values } = startCall(
				component,
				nodes.map((n) => n.name),
			);
			if (!missingArguments(component, values).length)
				return { component, name, values };
		}
	}
	if (available) return;
	const reason = offered
		? "every component is unavailable"
		: refused.size
			? `discovery answered ${[...refused].join(" and ")}`
			: "offers no component";
	throw Error(`This backend can add cards, but ${reason}.`);
}

/** Check that a new node is named first, and that a call finds its card. Returns why it could
 * not check all of that, if so. Exported for the suite's own tests. */
export async function checkCreate({
	session,
	create,
}: Pick<EditingFixture, "session" | "create">): Promise<string | undefined> {
	const { createSource, append } = session.read().capabilities;
	if (createSource !== true && append !== true)
		return "This backend creates no cards.";
	const { graphId, revision } = session.read().graph;
	const found = create ? undefined : await complete(session);
	const edit =
		create?.() ??
		(found && {
			graphId,
			baseRevision: revision,
			commands: [
				{
					kind: "create" as const,
					operationId: found.component.key,
					producer: found.component.producer,
					name: found.name,
					values: found.values,
				},
			],
		});
	if (!edit)
		return "Every component needs a value. Supply `create` to check this.";
	expect(edit.commands.map((c) => c.kind)).toEqual(["create"]);
	const { affected, created } = await commitNamed(session, edit);
	expect(created).toHaveLength(1);
	expect(affected[0]).toBe(created[0]);
	await session.undo();
	// What the canvas does with it. A call that needs a value would only wait.
	const studio = createStudioSession(session);
	onTestFinished(() => studio.close());
	const next = await complete(studio);
	if (!next)
		return "No call was started, because every component needs a value.";
	const id = await studio.calls.start(next.component);
	const { graph, calls } = studio.read();
	expect(graph.nodes.map((n) => n.id)).toContain(id);
	expect([...calls.created.keys()]).toEqual([id]);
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
	it(`${name}: names the nodes that a commit created and changed`, async () => {
		const { session, edit, batch } = await open();
		await commitNamed(session, edit());
		if (batch) await commitNamed(session, batch());
	});
	it(`${name}: names a node that it creates first, so that a call finds its card`, async (test) => {
		const skipped = await checkCreate(await open());
		if (skipped) test.skip(skipped);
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
		const refusal = refused();
		const preview = await session.preview(refusal);
		const result = await session.commit(refusal);
		if (result.status !== "rejected") throw Error(result.status);
		expect(result.message.trim()).not.toBe("");
		// A caller that commits without a preview must hear the same reason.
		expect(preview).toMatchObject({
			status: "rejected",
			message: result.message,
		});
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
		await expectNoDiscovery(session);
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
		expectKept(after, before);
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
	it(`${name}: does not call a write refused when its reply is lost`, async (test) => {
		const { session, edit, hold, lose } = await open();
		if (!hold || !lose) return test.skip("This backend cannot lose a reply.");
		const { graph } = session.read();
		const next = edit();
		hold();
		const write = session.commit(edit());
		lose();
		const result = await write;
		if (result.status !== "unknown") throw Error(result.status);
		expect(result.message.trim()).not.toBe("");
		const after = session.read();
		expect(after.connection).toBe("lost");
		expect(after.pending).toBeUndefined();
		// The document that was last confirmed stays, whatever the backend has saved.
		expect(after.graph).toBe(graph);
		// This one was never sent, so its outcome is known.
		expect((await session.commit(next)).status).toBe("rejected");
	});
	it(`${name}: does not call an undo refused when its reply is lost`, async (test) => {
		const { session, edit, hold, lose } = await open();
		if (!hold || !lose) return test.skip("This backend cannot lose a reply.");
		await session.commit(edit());
		hold();
		const undo = session.undo();
		lose();
		expect((await undo).status).toBe("unknown");
	});
	it(`${name}: does not call Code refused when its reply is lost`, async (test) => {
		const { session, code, hold, lose } = await open();
		const { source } = session;
		if (!hold || !lose || !source || !code)
			return test.skip("This backend cannot lose a reply to Code.");
		const [first] = code();
		hold();
		source.change(first);
		const submitted = source.submit();
		lose();
		expect((await submitted).status).toBe("unknown");
		expect(session.read().draft?.source).toBe(first);
	});
	for (const reply of ["release", "fail"] as const)
		it(`${name}: ignores a reply that arrives after closing (${reply})`, async (test) => {
			const { session, edit, hold, lose } = await open();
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
			// Only a backend that abandons the write knows that nothing was saved.
			expect(await write).toEqual(
				lose
					? { status: "unknown", message: expect.stringMatching(/\S/) }
					: { status: "conflict", revision: graph.revision },
			);
			expect(session.read()).toBe(closed);
			expect(closed.graph).toBe(graph);
			expect(notified).toBe(0);
		});
	for (const write of ["commit", "undo", "redo", "Code"] as const)
		it(`${name}: reports a write as saved when a subscriber closes on hearing of it (${write})`, async (test) => {
			const { session, edit, code } = await open();
			const { source } = session;
			if (write === "Code" && (!source || !code))
				return test.skip("This backend has no Code.");
			await session.commit(edit());
			if (write === "redo") await session.undo();
			const { graph } = session.read();
			const change = edit();
			if (write === "Code") source?.change(code?.()[0] ?? "");
			session.subscribe(() => {
				if (session.read().graph.revision > graph.revision) session.close();
			});
			const result =
				write === "commit"
					? await session.commit(change)
					: write === "Code"
						? await source?.submit()
						: await session[write]();
			expect(session.read().connection).toBe("closed");
			// Nothing else can tell the caller that the project did change.
			expect(result).toMatchObject({
				status: "committed",
				revision: session.read().graph.revision,
			});
		});
	it(`${name}: shows no call as running when a subscriber closes on hearing that it was saved`, async (test) => {
		const { cards } = await open();
		if (!cards) return test.skip("This session has no incomplete calls.");
		const { session, change } = cards;
		const { graph } = session.read();
		session.subscribe(() => {
			if (session.read().graph.revision > graph.revision) session.close();
		});
		await change();
		const closed = session.read();
		expect(closed.connection).toBe("closed");
		expect(closed.graph.revision).toBe(graph.revision + 1);
		expect(closed.calls.pending).toBeUndefined();
		expect(closed.calls.drafts).toEqual([]);
	});
	it(`${name}: gives up Code and calls on discard, and keeps confirmed edits and their history`, async (test) => {
		const { cards, code, edit } = await open();
		if (!cards) return test.skip("This session has no incomplete calls.");
		const { session } = cards;
		const first = session.read().graph.nodes;
		expect((await session.commit(edit())).status).toBe("committed");
		const before = session.read();
		// One call waits for its input, and Redo could return the other.
		const waiting = await session.calls.start(incomplete);
		const undone = await session.calls.start(incomplete);
		expect((await session.undo()).status).toBe("committed");
		expect(session.read().calls).toMatchObject({
			drafts: [{ id: waiting }],
			removed: [{ id: undone }],
		});
		if (session.source && code) {
			session.source.change(code()[0]);
			expect(session.read().draft).toBeDefined();
		}
		session.discard();
		const after = session.read();
		expect(after.draft).toBeUndefined();
		expect(after.calls).toMatchObject({ drafts: [], removed: [] });
		expect(after.document).toBe(before.document);
		expect(after.graph.nodes).toEqual(before.graph.nodes);
		expect(after.history).toEqual(before.history);
		expect(canEdit(after)).toBe(true);
		expect((await session.undo()).status).toBe("committed");
		expect(session.read().graph.nodes).toEqual(first);
	});
	it(`${name}: leaves an edit that is running alone on discard`, async (test) => {
		const { cards, hold } = await open();
		if (!cards) return test.skip("This session has no incomplete calls.");
		if (!hold) return test.skip("This backend never waits.");
		const { session, change } = cards;
		const { graph, history } = session.read();
		const { release } = hold();
		const running = change();
		const { pending, drafts } = session.read().calls;
		expect(pending).toBeDefined();
		session.discard();
		// The card that is running stays in sight.
		expect(session.read().calls).toMatchObject({ pending, drafts });
		release();
		await running;
		expect(session.read().calls).toMatchObject({ drafts: [] });
		expect(session.read().calls.pending).toBeUndefined();
		expect(session.read().graph.revision).toBe(graph.revision + 1);
		expect(session.read().history.position).toBe(history.position + 1);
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
			const { session, hold, code, abandonsCode } = await open();
			const { source } = session;
			if (!source || !hold || !code)
				return test.skip("This backend has no Code that runs.");
			if (!abandonsCode)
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
			const { session, hold, code, abandonsCode } = await open();
			const { source } = session;
			if (!source || !hold || !code)
				return test.skip("This backend has no Code that runs.");
			if (!abandonsCode)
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
	it(`${name}: blocks graph edits and history while Code is a draft`, async (test) => {
		const { session, edit, code } = await open();
		const { source } = session;
		if (!source || !code) return test.skip("This backend has no Code.");
		await session.commit(edit());
		const before = session.read();
		const change = edit();
		const [first] = code();
		source.change(first);
		const drafted = session.read();
		expect(drafted.draft).toEqual({
			source: first,
			baseRevision: before.graph.revision,
			status: "editing",
		});
		expect(canEdit(drafted)).toBe(false);
		expect(drafted.graph).toBe(before.graph);
		const conflict = { status: "conflict", revision: before.graph.revision };
		expect(await session.preview(change)).toEqual(conflict);
		expect(await session.commit(change)).toEqual(conflict);
		expect(await session.undo()).toEqual(conflict);
		expect(await session.redo()).toEqual(conflict);
		await expectNoDiscovery(session);
		expect(session.read()).toBe(drafted);
		source.discard();
		expect(session.read().draft).toBeUndefined();
		expect((await session.commit(change)).status).toBe("committed");
	});
	it(`${name}: completes Code with text that it accepts, and only while it can be edited`, async (test) => {
		const { session, code, hold, edit } = await open();
		const { source } = session;
		const start = { from: 0, to: 0 };
		if (!source || !code || !source.complete?.(start).length)
			return test.skip("This backend completes no Code.");
		const { document } = session.read();
		for (const { label, append } of source.complete(start)) {
			expect(label.trim()).not.toBe("");
			source.change(document?.source + append);
			expect((await source.submit()).status).toBe("committed");
			expect((await session.undo()).status).toBe("committed");
		}
		source.change(code()[0]);
		expect(source.complete(start)).toEqual([]);
		source.discard();
		expect(source.complete(start)).not.toEqual([]);
		if (hold) {
			const { release } = hold();
			const write = session.commit(edit());
			expect(source.complete(start)).toEqual([]);
			release();
			await write;
		}
		session.close();
		expect(source.complete(start)).toEqual([]);
	});
	it(`${name}: keeps newer text without a trace of the Code that failed before it`, async (test) => {
		const { session, hold, code, abandonsCode, failedEvaluation } =
			await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (failedEvaluation === "commits" && !abandonsCode)
			return test.skip("This backend commits a failed evaluation.");
		const [first, second] = code();
		const before = session.read();
		const { fail } = hold();
		source.change(first);
		const superseded = source.submit();
		source.change(second);
		fail();
		expect(await superseded).toEqual({ status: "superseded" });
		const after = session.read();
		expect(after.draft).toEqual({
			source: second,
			baseRevision: before.graph.revision,
			status: "editing",
		});
		expect(after.logs).toEqual(before.logs);
		expect(after.document).toBe(before.document);
		expect((await source.submit()).status).toBe("committed");
		expect(session.read().document?.source).toBe(second);
	});
	it(`${name}: commits superseded Code that failed and keeps newer text free of its reason`, async (test) => {
		const { session, hold, code, abandonsCode, failedEvaluation } =
			await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (failedEvaluation === "rejects" || abandonsCode)
			return test.skip("This backend drops superseded Code that fails.");
		const [first, second] = code();
		const before = session.read();
		const { fail } = hold();
		source.change(first);
		const landed = source.submit();
		source.change(second);
		fail();
		expect(await landed).toMatchObject({
			status: "committed",
			revision: before.graph.revision + 1,
		});
		expectFailure(session, before);
		const after = session.read();
		expect(after.document?.source).toBe(first);
		expect(after.draft).toEqual({
			source: second,
			baseRevision: after.graph.revision,
			status: "editing",
		});
		expect((await source.submit()).status).toBe("committed");
		expect(session.read().document?.source).toBe(second);
		expect(session.read().diagnostics ?? []).toEqual([]);
	});
	it(`${name}: publishes Code it could not abandon and keeps newer text as a draft`, async (test) => {
		const { session, hold, code, abandonsCode } = await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (abandonsCode) return test.skip("This backend abandons running Code.");
		const [first, second] = code();
		const { position } = session.read().history;
		const { release } = hold();
		source.change(first);
		const landed = source.submit();
		source.change(second);
		release();
		const result = await landed;
		const after = session.read();
		expect(result).toMatchObject({
			status: "committed",
			revision: after.graph.revision,
		});
		expect(after.document?.source).toBe(first);
		expect(after.history.position).toBe(position + 1);
		expect(after.draft).toEqual({
			source: second,
			baseRevision: after.graph.revision,
			status: "editing",
		});
		expect((await source.submit()).status).toBe("committed");
		expect(session.read().document?.source).toBe(second);
	});
	it(`${name}: cannot discard Code that is already running`, async (test) => {
		const { session, hold, code, abandonsCode } = await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (abandonsCode) return test.skip("This backend abandons running Code.");
		const [first, second] = code();
		const { release } = hold();
		source.change(first);
		const landed = source.submit();
		source.change(second);
		source.discard();
		// Only the text typed since goes away. The run itself still has to end.
		expect(session.read().draft).toMatchObject({
			source: first,
			status: "pending",
		});
		expect(canEdit(session.read())).toBe(false);
		release();
		expect((await landed).status).toBe("committed");
		expect(session.read().draft).toBeUndefined();
		expect(session.read().document?.source).toBe(first);
	});
	it(`${name}: does not leave refused Code ready to be submitted again`, async (test) => {
		const { session, hold, code, failedEvaluation } = await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (failedEvaluation === "commits")
			return test.skip("This backend commits a failed evaluation.");
		const [first] = code();
		const { fail } = hold();
		source.change(first);
		const refused = source.submit();
		fail();
		expect((await refused).status).toBe("rejected");
		// An editor submits whatever is `editing`, so this would run for ever.
		expect(session.read().draft).toMatchObject({
			source: first,
			status: "invalid",
		});
	});
	it(`${name}: shows why running Code failed after a discard, until it is discarded too`, async (test) => {
		const { session, hold, code, abandonsCode, failedEvaluation } =
			await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (abandonsCode) return test.skip("This backend abandons running Code.");
		if (failedEvaluation === "commits")
			return test.skip("This backend commits a failed evaluation.");
		const [first, second] = code();
		const { fail } = hold();
		source.change(first);
		const failed = source.submit();
		source.change(second);
		source.discard();
		fail();
		const result = await failed;
		if (result.status !== "rejected") throw Error(result.status);
		expect(result.message.trim()).not.toBe("");
		expect(session.read().draft).toMatchObject({
			source: first,
			status: "invalid",
			diagnostic: result.message,
		});
		source.discard();
		expect(session.read().draft).toBeUndefined();
		expect(canEdit(session.read())).toBe(true);
	});
	it(`${name}: commits running Code that failed after a discard, with its reason until it is undone`, async (test) => {
		const { session, hold, code, abandonsCode, failedEvaluation } =
			await open();
		const { source } = session;
		if (!source || !hold || !code)
			return test.skip("This backend has no Code that runs.");
		if (abandonsCode) return test.skip("This backend abandons running Code.");
		if (failedEvaluation === "rejects")
			return test.skip("This backend rejects a failed evaluation.");
		const [first, second] = code();
		const before = session.read();
		const { fail } = hold();
		source.change(first);
		const landed = source.submit();
		source.change(second);
		source.discard();
		fail();
		expect(await landed).toMatchObject({
			status: "committed",
			revision: before.graph.revision + 1,
		});
		expectFailure(session, before);
		const after = session.read();
		expect(after.document?.source).toBe(first);
		expect(after.draft).toBeUndefined();
		expect(canEdit(after)).toBe(true);
		// The reason belongs to the document, so typing and discarding leave it alone.
		source.change(second);
		expect(session.read().diagnostics).toEqual(after.diagnostics);
		source.discard();
		expect(session.read().diagnostics).toEqual(after.diagnostics);
		expect((await session.undo()).status).toBe("committed");
		expect(session.read().document?.source).toBe(before.document?.source);
		expect(session.read().diagnostics ?? []).toEqual([]);
	});
}
