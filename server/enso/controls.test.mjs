import assert from "node:assert/strict";
import test from "node:test";
import { controlQueries } from "./controls.mjs";
import { discoverMethods } from "./discovery.mjs";

const type = "Standard.Table.Table.Table";
function setup(widgets) {
	const session = {
		suggestionVersion: 1,
		get controlVersion() {
			return (this.snapshot ? "ready:" : "failed:") + this.suggestionVersion;
		},
		snapshot: {
			entries: [
				{
					id: 1,
					suggestion: {
						type: "method",
						name: "join",
						module: "Standard.Table.Table",
						selfType: type,
						arguments: [
							{ name: "self", reprType: type },
							{ name: "right", reprType: type },
						],
					},
				},
			],
		},
	};
	const graph = {
		graphId: "project",
		revision: 1,
		capabilities: { editSource: true },
		nodes: ["orders", "lookup"].map((name, i) => ({
			name,
			id: "node" + i,
			inputs: [],
			outputs: [{ id: "result", type }],
		})),
	};
	const context = {
		kind: "append",
		producer: { nodeId: "node0", portId: "result" },
	};
	const query = { graphId: graph.graphId, revision: graph.revision, context };
	const [d] = discoverMethods(session, graph, query).components;
	query.controls = { key: d.key, feeds: [{ name: "right", nodeId: "node1" }] };
	const requests = controlQueries(session, { widgets }, () => graph);
	return { session, graph, query, requests };
}
test("resolves a fresh method and compatible dependency without accepting arbitrary expression IDs", async () => {
	let calls = 0;
	const { graph, query, requests } = setup(
		async (id, d, _signal, { ids, bindings }) => {
			assert.deepEqual(bindings, new Set(["orders", "lookup"]));
			calls++;
			assert.equal(id, "node0");
			assert.equal(d.name, "join");
			assert.equal(ids.right, "node1");
			return [];
		},
	);
	assert.deepEqual(await requests.read(query), {
		kind: "controls",
		arguments: [],
	});
	for (const patch of [
		{ revision: 0 },
		{ graphId: "wrong" },
		{ controls: { ...query.controls, key: "other" } },
		{
			controls: {
				...query.controls,
				feeds: [{ name: "right", nodeId: "outside" }],
			},
		},
	])
		assert.notEqual(
			(await requests.read({ ...query, ...patch })).kind,
			"controls",
		);
	graph.capabilities.editSource = false;
	assert.equal((await requests.read(query)).kind, "unavailable");
	assert.equal(calls, 1);
});

test("writes interrupt pending and queued widgets before previews; late replies never replace a newer revision", async () => {
	const started = Promise.withResolvers(),
		release = Promise.withResolvers();
	let calls = 0;
	const { requests, query, graph, session } = setup(async (_id, _d, signal) => {
		calls++;
		started.resolve(signal);
		return release.promise;
	});
	const first = requests.read(query);
	const signal = await started.promise;
	const second = requests.read(query);
	await Promise.resolve();
	assert.equal(calls, 1);
	const stop = requests.cancel();
	assert.equal(signal.aborted, true);
	release.resolve([]);
	await stop;
	for (const r of await Promise.all([first, second]))
		assert.equal(r.kind, "conflict");
	assert.equal(calls, 1);
	const stale = requests.read(query);
	await Promise.resolve();
	session.suggestionVersion++;
	assert.equal((await stale).kind, "conflict");
	graph.revision++;
	assert.equal((await requests.read(query)).kind, "conflict");
});
test("a failed widget leaves the next query usable", async () => {
	let attempts = 0;
	const { requests, query } = setup(async () => {
		if (!attempts++) throw Error("engine");
		return [];
	});
	assert.equal((await requests.read(query)).kind, "unavailable");
	assert.equal((await requests.read(query)).kind, "controls");
});

test("a queued control expires without waiting for the first visualization", async (t) => {
	const timers = [];
	t.mock.method(AbortSignal, "timeout", () => {
		const timer = new AbortController();
		timers.push(timer);
		return timer.signal;
	});
	const gate = Promise.withResolvers();
	let calls = 0;
	const { requests, query } = setup(() => {
		calls++;
		return gate.promise;
	});
	const first = requests.read(query);
	await Promise.resolve();
	const queued = requests.read(query);
	try {
		assert.equal(timers.length, 2);
		timers[1].abort();
		assert.equal((await queued).kind, "unavailable");
	} finally {
		gate.resolve([]);
		await first;
	}
	await requests.cancel();
	assert.equal(calls, 1);
});

test("a wired Text field keeps the same literal encoding after disconnect", () => {
	const { session, graph, query } = setup();
	const text = "Standard.Base.Data.Text.Text";
	session.snapshot.entries[0].suggestion.arguments[1].reprType = text;
	graph.nodes[1].outputs[0].type = text;
	graph.nodes.push({
		...graph.nodes[0],
		name: "result",
		id: "node2",
		call: { callee: "orders.join", args: [{ code: "lookup" }] },
	});
	query.context.configureNodeId = "node2";
	const [d] = discoverMethods(session, graph, query).components;
	assert.equal(d.defaults[0], "lookup");
	assert.equal(d.arguments[0].widget, "string");
	assert.equal(d.arguments[0].editor, "text");
});

test("an in-flight reply is stale as soon as suggestion reload starts", async () => {
	const gate = Promise.withResolvers();
	const started = Promise.withResolvers();
	const { requests, session, query } = setup(async () => {
		started.resolve();
		return gate.promise;
	});
	const answer = requests.read(query);
	await started.promise;
	session.snapshot = undefined;
	gate.resolve([]);
	assert.equal((await answer).kind, "conflict");
});

test("discard interrupts only the abandoned control and releases the next card", async () => {
	const started = Promise.withResolvers();
	const release = Promise.withResolvers();
	let count = 0;
	const { requests, query } = setup(async (_id, _d, signal) => {
		if (++count === 1) {
			started.resolve(signal);
			await Promise.race([
				release.promise,
				new Promise((done) =>
					signal.addEventListener("abort", done, { once: true }),
				),
			]);
		}
		return [];
	});
	const controller = new AbortController();
	const first = requests.read(query, controller.signal);
	const active = await started.promise;
	const next = requests.read(query);
	controller.abort();
	try {
		assert.equal(active.aborted, true);
	} finally {
		release.resolve();
	}
	assert.equal((await first).kind, "conflict");
	assert.equal((await next).kind, "controls");
});
test("preserves discovery recovery advice if the index is already absent", async () => {
	const { requests, query, session } = setup(async () => []);
	session.snapshot = undefined;
	const answer = await requests.read(query);
	assert.equal(answer.kind, "unavailable");
	assert.match(answer.message, /Reopen/);
});

test("changed argument metadata gives recovery advice for an obsolete key", async () => {
	const { session, requests, query } = setup(async () => []);
	const right = session.snapshot.entries[0].suggestion.arguments[1];
	// A new default leaves the method's identity alone.
	Object.assign(right, { hasDefault: true, defaultValue: "New" });
	assert.equal((await requests.read(query)).kind, "controls");
	right.reprType = type + " | Standard.Base.Data.Text.Text";
	const result = await requests.read(query);
	assert.equal(result.kind, "unavailable");
	assert.equal(result.retryable, false);
	assert.match(result.message, /choose.*again/i);
});

for (const removed of [false, true])
	test(
		"confirmed card recovery after " +
			(removed ? "method removal" : "metadata change"),
		async () => {
			let calls = 0;
			const { session, graph, requests, query } = setup(async () => {
				calls++;
				return [];
			});
			graph.nodes.push({
				...graph.nodes[0],
				id: "node2",
				name: "result",
				call: { callee: "orders.join", args: [{ code: "lookup" }] },
			});
			query.context.configureNodeId = "node2";
			assert.equal((await requests.read(query)).kind, "controls");
			const method = session.snapshot.entries[0].suggestion;
			if (removed) method.name = "another";
			else
				method.arguments[1].reprType = type + " | Standard.Base.Data.Text.Text";
			const result = await requests.read(query);
			assert.equal(result.kind, "unavailable");
			assert.match(result.message, removed ? /Edit it in Code/ : /Reopen/);
			assert.equal(result.retryable, false);
			assert.equal(calls, 1);
		},
	);

test("a newly ambiguous draft keeps discovery advice without retry", async () => {
	let calls = 0;
	const { session, requests, query } = setup(async () => {
		calls++;
		return [];
	});
	assert.equal((await requests.read(query)).kind, "controls");
	const s = session.snapshot.entries[0].suggestion;
	session.snapshot.entries.push({
		id: 2,
		suggestion: {
			...s,
			arguments: [...s.arguments, { name: "other", reprType: type }],
		},
	});
	session.suggestionVersion++;
	assert.deepEqual(await requests.read(query), {
		kind: "unavailable",
		message: "Ambiguous call. Qualify it in Code.",
		retryable: false,
	});
	assert.equal(calls, 1);
});

test("never queries a method that takes a password", async () => {
	let calls = 0;
	const { session, graph, query, requests } = setup(async () => {
		calls++;
		return [];
	});
	session.snapshot.entries[0].suggestion.arguments.push({
		name: "password",
		reprType: "Standard.Base.Data.Text.Text",
		hasDefault: true,
		defaultValue: "''",
	});
	const { components } = discoverMethods(session, graph, {
		graphId: query.graphId,
		revision: query.revision,
		context: query.context,
	});
	query.controls.key = components[0].key;
	assert.equal((await requests.read(query)).kind, "unavailable");
	assert.equal(calls, 0);
});

test("rejects a card that is not in the current workflow", async () => {
	let calls = 0;
	const { query, requests } = setup(async () => {
		calls++;
		return [];
	});
	query.context.configureNodeId = "outside";
	const answer = await requests.read(query);
	assert.equal(answer.kind, "unavailable");
	assert.equal(answer.retryable, false);
	assert.equal(calls, 0);
});

test("late component groups leave a running control query valid", async () => {
	const gate = Promise.withResolvers();
	const { requests, session, query } = setup(() => gate.promise);
	// The session's search version also counts groups. Controls ignore them.
	const version = session.controlVersion;
	Object.defineProperty(session, "controlVersion", { value: version });
	const answer = requests.read(query);
	await Promise.resolve();
	session.suggestionVersion++;
	gate.resolve([]);
	assert.equal((await answer).kind, "controls");
});

test("checks nested choices against the pending draft name", async () => {
	const { requests, query } = setup(async (_id, _d, _signal, { bindings }) => {
		assert.ok(bindings.has("filtered"));
		return [];
	});
	query.controls.draftName = "filtered";
	assert.equal((await requests.read(query)).kind, "controls");
});

test("a reply too large to read is not offered for retry", async () => {
	const { requests, query } = setup(async () => {
		throw Object.assign(Error("Widget reply too large."), { tooLarge: true });
	});
	const answer = await requests.read(query);
	assert.equal(answer.kind, "unavailable");
	assert.equal(answer.retryable, false);
	assert.match(answer.message, /too many choices/i);
});
