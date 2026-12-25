import { expect, it, onTestFinished, vi } from "vitest";
import { type CallBackend, IncompleteCalls } from "./incomplete-calls";
import {
	type ComponentDescriptor,
	type DiscoveryRequest,
	type DiscoveryResult,
	type EditResult,
	type GraphEdit,
	type GraphSnapshot,
	type SessionState,
	selectedFile,
} from "./index";
import { notifySubscribers } from "./subscribers";

const take: ComponentDescriptor = {
	key: "take",
	label: "Take",
	name: "take",
	category: "Rows",
	aliases: [],
	result: "Table",
	arguments: [
		{ label: "count", choices: [] },
		{ label: "column", choices: [], optional: true },
	],
	defaults: ["", ""],
};
const zip: ComponentDescriptor = {
	...take,
	key: "zip",
	label: "Zip",
	name: "zip",
	arguments: [
		{ label: "right", editor: "feed", choices: [], type: "Table" },
		{ label: "mode", choices: [] },
	],
};
const node = (
	id: string,
	parameters?: ComponentDescriptor,
): GraphSnapshot["nodes"][number] => ({
	id,
	name: id,
	inputs: parameters
		? [
				{
					id: "self",
					type: "Table",
					role: "primary",
					required: true,
					binding: {
						kind: "connection",
						source: { nodeId: "trips", portId: "out" },
					},
				},
			]
		: [],
	outputs: [{ id: "out", type: "Table" }],
	...(parameters && { parameters }),
});

/** A backend whose replies the test gives. It waits for every edit unless `local`. */
function open({
	local = false,
	nodes = [node("trips"), node("first", { ...take, defaults: ["1", ""] })],
} = {}) {
	let state: ReturnType<CallBackend["read"]> = {
		graph: {
			graphId: "g",
			revision: 0,
			nodes,
			capabilities: { source: true, execution: true, history: true },
		},
		connection: "open",
		history: { position: 0 },
	};
	const listeners = new Set<() => void>();
	function publish(patch: Partial<typeof state>) {
		state = { ...state, ...patch };
		notifySubscribers(listeners);
	}
	/** Move to another revision, as a confirmed edit elsewhere does. */
	function advance(
		position = state.history.position + 1,
		patch: Partial<SessionState> = {},
	) {
		const { graph } = state;
		publish({
			pending: undefined,
			graph: { ...graph, revision: graph.revision + 1 },
			history: { position },
			...patch,
		});
	}
	const edits: GraphEdit[] = [];
	let answer: ((result: EditResult) => void) | undefined;
	const discover = vi.fn(
		async (_: DiscoveryRequest): Promise<DiscoveryResult> => ({
			kind: "components",
			components: [take, zip],
		}),
	);
	const committed = (affected = ["new"]): EditResult => ({
		status: "committed",
		revision: state.graph.revision,
		description: "Edit",
		affected,
	});
	const backend: CallBackend = {
		read: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		discover,
		async commit(edit) {
			edits.push(edit);
			if (local) {
				advance();
				return committed();
			}
			publish({ pending: { kind: "edit" } });
			return new Promise((resolve) => {
				answer = resolve;
			});
		},
	};
	const calls = new IncompleteCalls(backend);
	const leave = calls.connect();
	onTestFinished(leave);
	const settled = () =>
		vi.waitFor(() => expect(calls.read().pending).toBeUndefined());
	return {
		calls,
		leave,
		edits,
		discover,
		publish,
		advance,
		graph: () => state.graph,
		only() {
			const [draft, ...more] = calls.read().drafts;
			if (!draft || more.length) throw Error("Expected one draft.");
			return draft;
		},
		/** Land the edit that is running. */
		async land(affected?: string[]) {
			advance();
			answer?.(committed(affected));
			await settled();
		},
		async refuse(result: EditResult) {
			publish({ pending: undefined });
			answer?.(result);
			await settled();
		},
	};
}
const choose = (component: ComponentDescriptor): ComponentDescriptor => ({
	...component,
	producer: { nodeId: "trips", portId: "out" },
});
function fakeTime() {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

it("lists confirmed cards with their values and the producer they use", () => {
	const { calls, graph } = open();
	expect(calls.read().cards).toMatchObject([
		{
			id: "first",
			existing: true,
			values: ["1", ""],
			revision: 0,
			op: {
				producer: { nodeId: "trips", portId: "out" },
				component: { key: "take" },
			},
		},
	]);
	expect(calls.read().cards[0]?.choiceGraph).toBe(graph());
	expect(calls.read()).toBe(calls.read());
});
it("keeps a call waiting until its required arguments have values, then runs it", async () => {
	const { calls, edits, land } = open();
	const id = await calls.start(choose(take));
	expect(calls.read().drafts).toMatchObject([{ id, name: "take" }]);
	expect(calls.read().pending).toBeUndefined();
	expect(edits).toEqual([]);

	const created = calls.change(id, 0, "2");
	expect(edits).toEqual([
		{
			graphId: "g",
			baseRevision: 0,
			commands: [
				{
					kind: "create",
					operationId: "take",
					producer: { nodeId: "trips", portId: "out" },
					name: "take",
					values: ["2", ""],
				},
			],
		},
	]);
	expect(calls.read()).toMatchObject({ pending: id, drafts: [{ id }] });
	await land(["node-9"]);
	expect(await created).toBe("node-9");
	expect(calls.read().pending).toBeUndefined();
	expect(calls.read().drafts).toEqual([]);
	expect([...calls.read().created.keys()]).toEqual(["node-9"]);
});
it("names a new call apart from the cards and calls that exist", async () => {
	const { calls } = open({ nodes: [node("trips"), node("take")] });
	await calls.start(choose(take));
	await calls.start(choose(take));
	expect(calls.read().drafts.map((d) => d.name)).toEqual(["take2", "take3"]);
});
it("never shows a call as waiting for a backend that applies edits at once", async () => {
	const { calls, edits } = open({ local: true });
	const seen: number[] = [];
	calls.subscribe(() => seen.push(calls.read().drafts.length));
	const component = { ...take, defaults: ["1", ""] };
	expect(await calls.start(choose(component))).toBe("new");
	expect(edits).toHaveLength(1);
	expect(seen.every((drafts) => drafts === 0)).toBe(true);
	expect(calls.read().pending).toBeUndefined();
});
it("sends a chosen file once, with a placeholder for its value", async () => {
	const { calls, edits, refuse, only } = open();
	const file = {
		name: "trips.csv",
		size: 1,
		arrayBuffer: async () => new ArrayBuffer(1),
	};
	void calls.change("first", 0, file);
	expect(edits[0]?.attachment).toEqual({ file, index: 0 });
	expect(edits[0]?.commands).toMatchObject([
		{ kind: "configure", nodeId: "first", values: [selectedFile, ""] },
	]);
	await refuse({ status: "rejected", message: "Too wide." });
	expect(only()).toMatchObject({
		error: "Too wide.",
		attachment: { file, index: 0 },
	});
	// The same file can have new contents, so choosing it again always runs.
	void calls.change("first", 0, file);
	expect(edits).toHaveLength(2);
	await refuse({ status: "rejected", message: "Too wide." });
	// Another argument keeps the file. Typing over it does not.
	void calls.change("first", 1, "Trips");
	expect(edits[2]?.attachment).toEqual({ file, index: 0 });
	await refuse({ status: "rejected", message: "Too wide." });
	void calls.change("first", 0, "3");
	expect(edits[3]).not.toHaveProperty("attachment");
});
it("remembers live choices until the new card replaces the call", async () => {
	const { calls, land } = open();
	const id = await calls.start(choose(take));
	await calls.change(id, 1, "Trips", { live: true });
	await calls.change(id, 1, "Rides", { live: true });
	void calls.change(id, 0, "2");
	await land(["node-9"]);
	expect(calls.read().created.get("node-9")).toEqual(
		new Map([["column", "Rides"]]),
	);
	const other = await calls.start(choose(take));
	await calls.change(other, 1, "Trips", { live: true });
	await calls.change(other, 1, "typed");
	void calls.change(other, 0, "2");
	await land(["node-10"]);
	expect(calls.read().created.get("node-10")).toEqual(new Map());
});
it("refreshes a waiting call after another edit and keeps its values", async () => {
	const { calls, discover, advance, graph, only } = open();
	const id = await calls.start(choose(take));
	await calls.change(id, 1, "Trips");
	expect(discover).not.toHaveBeenCalled();
	advance();
	expect(discover).toHaveBeenCalledExactlyOnceWith({
		graphId: "g",
		revision: 1,
		context: { kind: "append", producer: { nodeId: "trips", portId: "out" } },
	});
	await vi.waitFor(() => expect(only().revision).toBe(1));
	expect(only()).toMatchObject({ id, values: ["", "Trips"] });
	expect(only().choiceGraph).toBe(graph());
	expect(discover).toHaveBeenCalledOnce();
});
it("refreshes a waiting call when only the metadata of its graph changed", async () => {
	const { calls, discover, publish, graph, only } = open();
	await calls.start(choose(take));
	publish({ graph: { ...graph() } });
	expect(discover).toHaveBeenCalledOnce();
	await vi.waitFor(() => expect(only().choiceGraph).toBe(graph()));
});
it("waits to refresh until the session accepts edits again", async () => {
	const { calls, discover, publish, advance } = open();
	await calls.start(choose(take));
	const draft = {
		source: "",
		baseRevision: 0,
		status: "editing",
	} as const;
	advance(1, { draft });
	expect(discover).not.toHaveBeenCalled();
	publish({ draft: undefined });
	expect(discover).toHaveBeenCalledOnce();
});
it("asks again after half a second and then every second while components load", async () => {
	fakeTime();
	const { calls, discover, advance, only } = open();
	await calls.start(choose(take));
	discover.mockResolvedValue({
		kind: "unavailable",
		message: "Loading.",
		retryable: true,
	});
	advance();
	await vi.advanceTimersByTimeAsync(499);
	expect(discover).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(discover).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(999);
	expect(discover).toHaveBeenCalledTimes(2);
	discover.mockResolvedValue({ kind: "components", components: [take] });
	await vi.advanceTimersByTimeAsync(1);
	expect(discover).toHaveBeenCalledTimes(3);
	expect(only().revision).toBe(1);
	expect(only().stale).toBe(false);
});
it("stops asking once it is disconnected", async () => {
	fakeTime();
	const { discover, publish, advance, graph } = open();
	const backend: CallBackend = {
		read: () => ({
			graph: graph(),
			connection: "open",
			history: { position: 0 },
		}),
		subscribe: (listener) => {
			follow = listener;
			return () => {};
		},
		discover,
		commit: async () => ({ status: "unchanged" }),
	};
	let follow = () => {};
	const calls = new IncompleteCalls(backend);
	const leave = calls.connect();
	await calls.start(choose(take));
	discover.mockResolvedValue({
		kind: "unavailable",
		message: "Loading.",
		retryable: true,
	});
	advance();
	follow();
	await vi.advanceTimersByTimeAsync(0);
	expect(discover).toHaveBeenCalledTimes(1);
	leave();
	await vi.advanceTimersByTimeAsync(5000);
	expect(discover).toHaveBeenCalledTimes(1);
	publish({});
});
it("ignores a refresh that a newer revision has overtaken", async () => {
	const { calls, discover, advance, only } = open();
	await calls.start(choose(take));
	let late!: (result: DiscoveryResult) => void;
	discover.mockReturnValueOnce(
		new Promise((resolve) => {
			late = resolve;
		}),
	);
	advance();
	advance();
	await vi.waitFor(() => expect(only().revision).toBe(2));
	const before = calls.read();
	late({ kind: "unavailable", message: "Too late." });
	for (let i = 0; i < 10; i++) await undefined;
	expect(calls.read()).toBe(before);
});
it.each<[string, DiscoveryResult | Error, RegExp]>([
	["fails", Error("No answer."), /No answer/],
	["refuses", { kind: "unavailable", message: "Not now." }, /Not now/],
	["lost it", { kind: "components", components: [zip] }, /Choose it again/],
])(
	"explains a waiting call that cannot refresh because discovery %s",
	async (_, reply, reason) => {
		const { calls, discover, advance, only } = open();
		const id = await calls.start(choose(take));
		if (reply instanceof Error) discover.mockRejectedValueOnce(reply);
		else discover.mockResolvedValueOnce(reply);
		advance();
		await vi.waitFor(() => expect(only().error).toMatch(reason));
		expect(only().stale).toBe(true);
		await calls.change(id, 0, "2");
		expect(only().values).toEqual(["", ""]);
	},
);
it("runs a call that was completed during a refresh once the refresh lands", async () => {
	const { calls, edits, publish, graph } = open();
	const id = await calls.start(choose(take));
	publish({ graph: { ...graph() } });
	void calls.change(id, 0, "2");
	expect(edits).toEqual([]);
	await vi.waitFor(() => expect(edits).toHaveLength(1));
	expect(calls.read().pending).toBe(id);
});
it("keeps a complete call queued while it is held", async () => {
	const { calls, edits, publish, graph, only } = open();
	const id = await calls.start(choose(take));
	const release = calls.hold();
	publish({ graph: { ...graph() } });
	await calls.change(id, 0, "2");
	await vi.waitFor(() => expect(only().choiceGraph).toBe(graph()));
	const releaseOther = calls.hold();
	release();
	release();
	// Another part of the page still holds it.
	expect(edits).toEqual([]);
	releaseOther();
	expect(edits).toHaveLength(1);
});
it("does not send a refused call again when the hold that queued it ends", async () => {
	const { calls, edits, publish, graph, only, refuse } = open();
	const id = await calls.start(choose(take));
	const release = calls.hold();
	publish({ graph: { ...graph() } });
	await calls.change(id, 0, "2");
	await vi.waitFor(() => expect(only().choiceGraph).toBe(graph()));
	expect(edits).toEqual([]);
	// A complete change still runs at once, and takes the queued values with it.
	void calls.change(id, 1, "Trips");
	expect(edits).toHaveLength(1);
	await refuse({ status: "rejected", message: "No." });
	release();
	expect(edits).toHaveLength(1);
	expect(only()).toMatchObject({ error: "No.", values: ["2", "Trips"] });
});
it("leaves queued calls waiting when whatever held them goes away", async () => {
	const { calls, edits, publish, graph, only } = open();
	const id = await calls.start(choose(take));
	const release = calls.hold();
	publish({ graph: { ...graph() } });
	await calls.change(id, 0, "2");
	await vi.waitFor(() => expect(only().choiceGraph).toBe(graph()));
	release({ resume: false });
	expect(edits).toEqual([]);
	// The hold has ended, so the next view to end one can run them.
	calls.hold()();
	expect(edits).toHaveLength(1);
});
it("runs nothing when a hold ends after disconnecting, until it connects again", async () => {
	const { calls, edits, publish, graph, only, leave } = open();
	const id = await calls.start(choose(take));
	const release = calls.hold();
	publish({ graph: { ...graph() } });
	await calls.change(id, 0, "2");
	await vi.waitFor(() => expect(only().choiceGraph).toBe(graph()));
	leave();
	release();
	expect(edits).toEqual([]);
	onTestFinished(calls.connect());
	expect(edits).toHaveLength(1);
});
it.each([true, false])(
	"refreshes a stale call when its function returns, without running it (local=%s)",
	async (local) => {
		const { calls, edits, discover, advance, only } = open({ local });
		await calls.start(choose({ ...take, defaults: ["", "Trips"] }));
		discover.mockResolvedValueOnce({ kind: "components", components: [zip] });
		advance();
		await vi.waitFor(() => expect(only().stale).toBe(true));
		advance();
		await vi.waitFor(() => expect(only().stale).toBe(false));
		expect(only()).toMatchObject({ values: ["", "Trips"], error: undefined });
		expect(edits).toEqual([]);
	},
);
it("does not run a queued call whose input was lost", async () => {
	const feeds = {
		...zip,
		arguments: zip.arguments.map((a, i) =>
			i ? a : { ...a, choices: ["other"], feeds: ["other"] },
		),
	};
	const { calls, edits, publish, graph, only, discover } = open({
		nodes: [node("trips"), node("other")],
	});
	const id = await calls.start(choose(feeds));
	await calls.change(id, 0, "other");
	expect(only().ports).toEqual([{ nodeId: "other", portId: "out" }, undefined]);
	discover.mockResolvedValue({ kind: "components", components: [zip] });
	publish({ graph: { ...graph(), nodes: [node("trips")] } });
	await calls.change(id, 1, "inner");
	await vi.waitFor(() =>
		expect(only().error).toMatch(/Connection lost for right/),
	);
	expect(only().values).toEqual(["", "inner"]);
	expect(edits).toEqual([]);
});
it("retries an unchanged value only where the backend restored the document", async () => {
	const { calls, edits, refuse, publish, graph, only } = open();
	void calls.change("first", 0, "2");
	publish({ graph: { ...graph(), revision: 1 } });
	await refuse({ status: "rejected", message: "Failed.", restored: 1 });
	// The card follows the restored document, so it can still be edited.
	expect(only()).toMatchObject({ error: "Failed.", revision: 1 });
	expect(only().stale).toBeUndefined();
	void calls.change("first", 0, "2");
	expect(edits).toHaveLength(2);
	expect(edits[1]?.baseRevision).toBe(1);
	await refuse({ status: "rejected", message: "Failed." });
	void calls.change("first", 0, "2");
	expect(edits).toHaveLength(2);
});
it("explains each way that an edit can end without being confirmed", async () => {
	const { calls, refuse, only } = open();
	const unconfirmed: [EditResult, string][] = [
		[{ status: "rejected", message: "No." }, "No."],
		[
			{ status: "unknown", message: "Reopen." },
			"Reopen. Your change may have been saved.",
		],
		[
			{ status: "conflict", revision: 0 },
			"Workflow changed. Start the edit again.",
		],
	];
	for (const [i, [result, error]] of unconfirmed.entries()) {
		void calls.change("first", 0, String(i + 2));
		await refuse(result);
		expect(only()).toMatchObject({ error, values: [String(i + 2), ""] });
	}
});
it("marks a refused edit stale once the workflow moves on", async () => {
	const { calls, refuse, advance, only } = open();
	void calls.change("first", 0, "2");
	await refuse({ status: "rejected", message: "No." });
	advance();
	await vi.waitFor(() => expect(only().stale).toBe(true));
	expect(only().error).toBe(
		"Workflow changed. Discard and edit this card again.",
	);
	calls.discard("first");
	expect(calls.read().drafts).toEqual([]);
	expect(calls.read().removed).toHaveLength(1);
});
it("restores one refused argument and lets the others be sent again", async () => {
	const { calls, edits, refuse, only } = open();
	void calls.change("first", 0, "2");
	await refuse({ status: "rejected", message: "No." });
	void calls.change("first", 1, "Trips");
	await refuse({ status: "rejected", message: "No." });
	expect(calls.cancelArgument("first", 1)).toBe("");
	expect(only().values).toEqual(["2", ""]);
	void calls.change("first", 0, "2");
	expect(edits).toHaveLength(3);
	await refuse({ status: "rejected", message: "No." });
	expect(calls.cancelArgument("first", 0)).toBe("1");
	expect(calls.read().drafts).toEqual([]);
	expect(calls.cancelArgument("first", 0)).toBeUndefined();
});
it("takes back waiting calls and wire edits in the order they were made", async () => {
	const { calls, advance, graph, only } = open();
	const first = await calls.start(choose(take));
	advance();
	await vi.waitFor(() => expect(only().revision).toBe(1));
	const second = await calls.start(choose(take));
	const drafts = () => calls.read().drafts.map((d) => d.id);
	expect(calls.undo()).toBe(true);
	expect(drafts()).toEqual([first]);
	// The confirmed edit came after the first call, so it is next.
	expect(calls.undo()).toBe(false);
	advance(0);
	expect(calls.undo()).toBe(true);
	expect(drafts()).toEqual([]);
	expect(calls.redo({})).toBe(true);
	expect(drafts()).toEqual([first]);
	const redo = {};
	expect(calls.redo(redo)).toBe(false);
	advance(1);
	calls.endRedo(redo, graph().revision);
	expect(calls.redo({})).toBe(true);
	expect(drafts()).toEqual([first, second]);
});
it("forgets the calls that undo took away when a new edit is confirmed", async () => {
	const { calls, advance } = open();
	await calls.start(choose(take));
	calls.undo();
	expect(calls.read().removed).toHaveLength(1);
	advance();
	expect(calls.read().removed).toEqual([]);
});
it("offers the argument slots that accept an output, on waiting calls too", async () => {
	const feeds = {
		...zip,
		arguments: zip.arguments.map((a, i) =>
			i ? a : { ...a, choices: ["trips"], feeds: ["trips"] },
		),
	};
	const { calls, publish } = open();
	const id = await calls.start(choose(feeds));
	const producer = { nodeId: "trips", portId: "out" };
	expect(calls.targets(producer)).toMatchObject([
		{
			target: { nodeId: id, portId: "right" },
			preview: { status: "ready" },
		},
	]);
	publish({ connection: "lost" });
	expect(calls.targets(producer)).toEqual([]);
});
it("does nothing while the session does not accept edits", async () => {
	const { calls, edits, publish } = open();
	publish({ connection: "lost" });
	const before = calls.read();
	await calls.start(choose(take));
	await calls.change("first", 0, "2");
	await calls.change("missing", 0, "2");
	expect(calls.read()).toBe(before);
	expect(edits).toEqual([]);
});
it.each<[string, Partial<SessionState>, Partial<SessionState>]>([
	["the connection is lost", { connection: "lost" }, { connection: "open" }],
	[
		"Code has a draft",
		{ draft: { source: "", baseRevision: 0, status: "editing" } },
		{ draft: undefined },
	],
	[
		"another write runs",
		{ pending: { kind: "history" } },
		{ pending: undefined },
	],
])("keeps a refused card as it is while %s", async (_, block, unblock) => {
	const { calls, edits, publish, refuse } = open();
	void calls.change("first", 0, "2");
	await refuse({ status: "rejected", message: "No." });
	publish(block);
	const before = calls.read();
	// The confirmed value would restore the card if edits were accepted.
	await calls.change("first", 0, "1");
	expect(calls.read()).toBe(before);
	expect(calls.cancelArgument("first", 0)).toBeUndefined();
	expect(calls.read()).toBe(before);
	calls.discard("first");
	expect(calls.read()).toBe(before);
	publish(unblock);
	await calls.change("first", 0, "1");
	expect(calls.read().drafts).toEqual([]);
	expect(edits).toHaveLength(1);
});
it("explains a value that the argument does not offer and keeps the old one", async () => {
	const { calls, edits, only } = open();
	const id = await calls.start(choose({ ...zip, defaults: ["", "inner"] }));
	expect(await calls.change(id, 0, "nothing")).toBe(id);
	expect(only()).toMatchObject({
		values: ["", "inner"],
		error: "Choose a compatible output.",
	});
	await calls.change(id, 1, "outer");
	expect(only().error).toBeUndefined();
	expect(edits).toEqual([]);
});
/** Leave an existing card with an explanation and nothing else. */
async function explained() {
	const fixture = open({
		nodes: [
			node("trips"),
			node("other", { ...zip, defaults: ["trips", "inner"] }),
		],
	});
	await fixture.calls.change("other", 0, "nothing");
	expect(fixture.only()).toMatchObject({
		existing: true,
		values: ["trips", "inner"],
		error: "Choose a compatible output.",
	});
	return fixture;
}
it("drops an explanation when the card's current value is chosen again", async () => {
	const { calls, edits } = await explained();
	expect(await calls.change("other", 1, "inner")).toBe("other");
	expect(calls.read().drafts).toEqual([]);
	expect(calls.read().removed).toEqual([]);
	expect(edits).toEqual([]);
});
it.each<[string, Partial<SessionState>]>([
	["the connection is lost", { connection: "lost" }],
	["another write runs", { pending: { kind: "edit" } }],
	[
		"Code is a draft",
		{ draft: { source: "", baseRevision: 0, status: "editing" } },
	],
])("keeps an explanation while %s", async (_, blocked) => {
	const { calls, publish, only } = await explained();
	publish(blocked);
	const before = only();
	await calls.change("other", 1, "inner");
	expect(calls.cancelArgument("other", 0)).toBeUndefined();
	expect(only()).toBe(before);
});
it("drops an explanation on Escape", async () => {
	const { calls } = await explained();
	expect(calls.cancelArgument("other", 0)).toBe("trips");
	expect(calls.read().drafts).toEqual([]);
});
it("drops an explanation when the workflow moves on, instead of marking it stale", async () => {
	const { calls, advance } = await explained();
	advance();
	await vi.waitFor(() => expect(calls.read().drafts).toEqual([]));
	expect(calls.read().cards).toMatchObject([{ id: "other", revision: 1 }]);
	expect(calls.read().cards[0]).not.toHaveProperty("error");
});
it("recovers a waiting call whose producer was removed once it is back", async () => {
	const { calls, edits, advance, graph, only } = open();
	await calls.start(choose({ ...take, defaults: ["", "Trips"] }));
	const { nodes } = graph();
	const without = nodes.filter((n) => n.id !== "trips");
	advance(1, { graph: { ...graph(), revision: 1, nodes: without } });
	await vi.waitFor(() => expect(only().stale).toBe(true));
	advance(0, { graph: { ...graph(), revision: 2, nodes } });
	await vi.waitFor(() => expect(only().stale).toBe(false));
	expect(only()).toMatchObject({ values: ["", "Trips"], error: undefined });
	expect(edits).toEqual([]);
});
it("adds a call to the output it was discovered for, on a node with several", async () => {
	const split = {
		...node("split"),
		outputs: [
			{ id: "matched", type: "Table" },
			{ id: "other", type: "Table" },
		],
	};
	const { calls, edits, discover, advance, only } = open({ nodes: [split] });
	const producer = { nodeId: "split", portId: "other" };
	const id = await calls.start({ ...take, producer });
	expect(only().error).toBeUndefined();
	discover.mockClear();
	advance(0);
	await vi.waitFor(() => expect(only().revision).toBe(1));
	expect(only().stale).toBeFalsy();
	expect(discover.mock.calls.map(([q]) => q.context)).toEqual([
		{ kind: "append", producer },
	]);
	void calls.change(id, 0, "2");
	expect(edits[0]?.commands).toMatchObject([{ kind: "create", producer }]);
});
it("keeps a waiting call whose output has gone from its node", async () => {
	const { calls, discover, advance, graph, only } = open();
	await calls.start(choose(take));
	discover.mockClear();
	const nodes = graph().nodes.map((n) => ({
		...n,
		outputs: [{ id: "renamed", type: "Table" }],
	}));
	advance(1, { graph: { ...graph(), revision: 1, nodes } });
	await vi.waitFor(() => expect(only().stale).toBe(true));
	expect(only().error).toBe("Output unavailable.");
	// A server may take a query about an output that is not there for a fault.
	expect(discover).not.toHaveBeenCalled();
});
