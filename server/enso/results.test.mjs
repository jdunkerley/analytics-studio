import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { projectGraph, withTooling } from "./graph.mjs";
import { decodePreview, openResults } from "./results.mjs";

const engine = process.env.ENSO_IDE_ROOT && process.env.ENSO_BIN;
const upstream = {
	skip:
		!process.env.ENSO_IDE_ROOT &&
		"Set ENSO_IDE_ROOT to use upstream visualization tooling",
};
async function createView(t) {
	const { Doc, Visualizations, DistributedProject } = await withTooling(
		async (app) => ({
			...(await import(`${app}ydoc-shared/node_modules/yjs/dist/yjs.mjs`)),
			...(await import(`${app}ydoc-shared/dist/visualizations.js`)),
			...(await import(`${app}ydoc-shared/dist/yjsModel.js`)),
		}),
	);
	const indexDoc = new Doc(),
		doc = new Doc();
	new DistributedProject(indexDoc).adoptVisualizationsDoc(doc);
	const provider = Object.assign(new EventEmitter(), {
		synced: true,
		destroy() {},
	});
	const view = await openResults({
		indexDoc,
		contextId: crypto.randomUUID(),
		snapshot: { entries: [] },
		attach: () => provider,
		on: () => () => {},
	});
	t.after(() => {
		view.close();
		indexDoc.destroy();
	});
	const nodes = [0, 1].map(() => ({
		id: crypto.randomUUID(),
		outputs: [{ id: "result", type: "Integer" }],
	}));
	return { view, nodes, provider, vis: new Visualizations(doc) };
}
test("previews arrive when the server answers syncs but stops sending updates", {
	...upstream,
	timeout: 10000,
}, async (t) => {
	const { Doc, Visualizations, DistributedProject, ...lib } = await withTooling(
		async (app) => ({
			...(await import(`${app}ydoc-shared/node_modules/yjs/dist/yjs.mjs`)),
			...(await import(`${app}ydoc-shared/dist/visualizations.js`)),
			...(await import(`${app}ydoc-shared/dist/yjsModel.js`)),
			...(await import(
				`${app}gui/node_modules/y-websocket/src/y-websocket.js`
			)),
			sync: await import(`${app}gui/node_modules/y-protocols/sync.js`),
			encoding: await import(`${app}gui/node_modules/lib0/encoding.js`),
			decoding: await import(`${app}gui/node_modules/lib0/decoding.js`),
		}),
	);
	const { WebsocketProvider, sync, encoding, decoding } = lib;
	const server = new Doc();
	// Enso can apply client updates and answer syncs without broadcasting.
	class SilentSocket {
		OPEN = 1;
		readyState = 0;
		constructor() {
			queueMicrotask(() => {
				this.readyState = 1;
				this.onopen();
			});
		}
		send(data) {
			const decoder = decoding.createDecoder(new Uint8Array(data));
			if (decoding.readVarUint(decoder) !== 0) return;
			const encoder = encoding.createEncoder();
			encoding.writeVarUint(encoder, 0);
			sync.readSyncMessage(decoder, encoder, server, null);
			if (encoding.length(encoder) > 1)
				queueMicrotask(() =>
					this.onmessage({ data: encoding.toUint8Array(encoder) }),
				);
		}
		close() {
			this.readyState = 3;
		}
	}
	const indexDoc = new Doc(),
		doc = new Doc();
	new DistributedProject(indexDoc).adoptVisualizationsDoc(doc);
	const view = await openResults({
		indexDoc,
		contextId: crypto.randomUUID(),
		attach: (target, room, options) =>
			new WebsocketProvider("ws://enso.test", room, target, {
				disableBc: true,
				WebSocketPolyfill: SilentSocket,
				...options,
			}),
		on: () => () => {},
	});
	t.after(() => {
		view.close();
		indexDoc.destroy();
	});
	const answers = new Visualizations(server);
	answers.slots.observeDeep(() => {
		for (const slot of answers.entries())
			if (slot.status === "pending")
				queueMicrotask(() =>
					answers.recordResponse(
						slot.requestId,
						new TextEncoder().encode("42"),
					),
				);
	});
	const nodes = [
		{
			id: crypto.randomUUID(),
			outputs: [{ id: "result", type: "Integer" }],
		},
	];
	// Later reads use the same connection, so it must keep recovering.
	for (let i = 0; i < 2; i++) {
		const late = AbortSignal.timeout(4000);
		const [result] = await view.read({ nodes }, late);
		assert.deepEqual(result.preview, decodePreview(42));
	}
});
test(
	"a lost visualization connection rejects reads and releases slots",
	upstream,
	async (t) => {
		const { view, nodes, provider, vis } = await createView(t);
		const pending = view.read({ nodes });
		provider.emit("connection-close");
		try {
			await assert.rejects(
				Promise.race([
					pending,
					Promise.resolve().then(() => {
						throw Error("Still pending");
					}),
				]),
				/session closed/,
			);
			assert.equal(vis.slots.size, 0);
			await assert.rejects(view.read({ nodes }), /session closed/);
		} finally {
			view.close();
		}
	},
);
test(
	"asking for argument controls first leaves the previews their one reattach",
	upstream,
	async (t) => {
		const { methodPointer } = await import("./discovery.mjs");
		const { view, nodes, vis } = await createView(t);
		const controls = view.widgets(nodes[0].id, {
			name: "filter",
			arguments: [],
			[methodPointer]: { module: "M", definedOnType: "M.T" },
		});
		while (!vis.slots.size)
			await new Promise((resolve) => setImmediate(resolve));
		const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
		vis.recordResponse([...vis.slots.keys()][0], encode([]));
		assert.deepEqual(await controls, []);
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const read = view.read({ nodes });
		const first = [...vis.slots.keys()];
		t.mock.timers.tick(10000);
		const second = [...vis.slots.keys()];
		assert.ok(second.every((id) => !first.includes(id)));
		for (const id of second) vis.recordResponse(id, encode(42));
		assert.equal((await read).length, 2);
	},
);
test("an unanswered control query reattaches once", upstream, async (t) => {
	const { methodPointer } = await import("./discovery.mjs");
	const { view, nodes, vis } = await createView(t);
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const controls = view.widgets(nodes[0].id, {
		name: "filter",
		arguments: [],
		[methodPointer]: { module: "M", definedOnType: "M.T" },
	});
	while (!vis.slots.size) await new Promise((resolve) => setImmediate(resolve));
	const [first] = vis.slots.keys();
	t.mock.timers.tick(5000);
	const [second, ...others] = vis.slots.keys();
	assert.notEqual(second, first);
	assert.equal(others.length, 0);
	t.mock.timers.tick(5000);
	assert.deepEqual([...vis.slots.keys()], [second]);
	vis.recordResponse(second, new TextEncoder().encode("[]"));
	assert.deepEqual(await controls, []);
	assert.equal(vis.slots.size, 0);
});
test(
	"asking for argument controls first keeps previews able to reconnect",
	upstream,
	async (t) => {
		const { methodPointer } = await import("./discovery.mjs");
		const { view, nodes, provider, vis } = await createView(t);
		const abort = new AbortController();
		const controls = view.widgets(
			nodes[0].id,
			{
				name: "filter",
				arguments: [],
				[methodPointer]: { module: "M", definedOnType: "M.T" },
			},
			abort.signal,
		);
		while (!vis.slots.size)
			await new Promise((resolve) => setImmediate(resolve));
		provider.synced = false;
		provider.emit("connection-close");
		assert.equal(view.closed, false);
		abort.abort(Error("Moved on"));
		await assert.rejects(controls, /Moved on/);
		const read = view.read({ nodes });
		provider.synced = true;
		provider.emit("sync", true);
		while (!vis.slots.size)
			await new Promise((resolve) => setImmediate(resolve));
		for (const id of vis.slots.keys())
			vis.recordResponse(id, new TextEncoder().encode("42"));
		assert.equal((await read).length, 2);
		provider.emit("connection-close");
		assert.equal(view.closed, true);
	},
);
test(
	"an oversized control reply is refused before it is parsed",
	upstream,
	async (t) => {
		const { methodPointer } = await import("./discovery.mjs");
		const { view, nodes, vis } = await createView(t);
		const parse = t.mock.method(JSON, "parse");
		const controls = view.widgets(nodes[0].id, {
			name: "filter",
			arguments: [],
			[methodPointer]: { module: "M", definedOnType: "M.T" },
		});
		while (!vis.slots.size)
			await new Promise((resolve) => setImmediate(resolve));
		const before = parse.mock.callCount();
		vis.recordResponse([...vis.slots.keys()][0], new Uint8Array(8_000_001));
		await assert.rejects(controls, { tooLarge: true });
		assert.equal(parse.mock.callCount(), before);
		assert.equal(vis.slots.size, 0);
		assert.equal(view.closed, false);
	},
);
test(
	"argument controls and previews load together and release their slots",
	upstream,
	async (t) => {
		const { methodPointer } = await import("./discovery.mjs");
		const { view, nodes, vis } = await createView(t);
		const descriptor = {
			name: "filter",
			arguments: [{ label: "column" }],
			[methodPointer]: { module: "M", definedOnType: "M.T" },
		};
		const answer = (id, value) =>
			vis.recordResponse(id, new TextEncoder().encode(JSON.stringify(value)));
		const added = async (start) => {
			const before = new Set(vis.slots.keys());
			const result = start();
			while (vis.slots.size === before.size)
				await new Promise((resolve) => setImmediate(resolve));
			return {
				result,
				ids: [...vis.slots.keys()].filter((k) => !before.has(k)),
			};
		};
		const controls = await added(() => view.widgets(nodes[0].id, descriptor));
		const slot = vis.getSlot(controls.ids[0]);
		assert.equal(slot.nodeExternalId, nodes[0].id);
		assert.equal(slot.request.expression.name, "get_widget_json");
		// A slow query for controls must not reject the previews an edit needs.
		const previews = await added(() => view.read({ nodes }));
		await assert.rejects(view.read({ nodes }), /read in progress/);
		for (const id of previews.ids) answer(id, 42);
		assert.equal((await previews.result).length, 2);
		answer(controls.ids[0], [["column", { constructor: "Text_Input" }]]);
		assert.deepEqual(await controls.result, [
			{ name: "column", editor: { kind: "text" } },
		]);
		assert.equal(vis.slots.size, 0);
		const abort = new AbortController();
		const cancelled = await added(() =>
			view.widgets(nodes[0].id, descriptor, abort.signal),
		);
		abort.abort(Error("Moved on"));
		await assert.rejects(cancelled.result, /Moved on/);
		const closing = await added(() => view.widgets(nodes[0].id, descriptor));
		const reading = await added(() => view.read({ nodes }));
		view.close();
		await assert.rejects(closing.result, /session closed/);
		await assert.rejects(reading.result, /session closed/);
		assert.equal(vis.slots.size, 0);
	},
);
test(
	"only pending initial slots are replaced, preserving completed values and order",
	upstream,
	async (t) => {
		const { view, nodes, vis } = await createView(t);
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const read = view.read({ nodes });
		const ids = [...vis.slots.keys()];
		vis.recordResponse(ids[1], new TextEncoder().encode("42"));
		t.mock.timers.tick(10000);
		assert.ok(vis.getSlot(ids[1]));
		assert.equal(vis.getSlot(ids[0]), null);
		const replacement = [...vis.entries()].find(
			(slot) => slot.requestId !== ids[1],
		);
		assert.equal(replacement.nodeExternalId, nodes[0].id);
		vis.recordResponse(replacement.requestId, new TextEncoder().encode("7"));
		const results = await read;
		assert.deepEqual(
			results.map((r) => r.preview),
			[decodePreview(7), decodePreview(42)],
		);
		assert.equal(vis.slots.size, 0);
	},
);
test(
	"stalled initial previews reattach once under the original deadline",
	upstream,
	async (t) => {
		const { view, nodes, vis } = await createView(t);
		t.mock.timers.enable({ apis: ["setTimeout"] });
		assert.deepEqual(await view.read({ nodes: [] }), []);
		const read = view.read({ nodes });
		const first = [...vis.entries()];
		t.mock.timers.tick(10000);
		const next = [...vis.entries()];
		assert.equal(next.length, 2);
		assert.ok(
			next.every(
				(slot) => !first.some((old) => old.requestId === slot.requestId),
			),
		);
		t.mock.timers.tick(10000);
		assert.deepEqual(
			[...vis.entries()].map((s) => s.requestId),
			next.map((s) => s.requestId),
		);
		for (const slot of next)
			vis.recordResponse(slot.requestId, new TextEncoder().encode("42"));
		assert.equal((await read).length, 2);
		assert.equal(vis.slots.size, 0);
		const second = view.read({ nodes });
		const ids = [...vis.slots.keys()];
		t.mock.timers.tick(10000);
		assert.deepEqual([...vis.slots.keys()], ids);
		t.mock.timers.tick(20000);
		await assert.rejects(second, /timed out/);
		assert.equal(vis.slots.size, 0);
	},
);
test(
	"Enso visualization slots correlate out-of-order replies",
	upstream,
	async (t) => {
		const { view, nodes, vis } = await createView(t);
		const pending = view.read({ nodes });
		assert.equal(vis.slots.size, 2);
		for (const slot of [...vis.entries()].reverse()) {
			vis.recordResponse(
				slot.requestId,
				new TextEncoder().encode(
					slot.nodeExternalId === nodes[0].id ? "42" : "12",
				),
			);
		}
		const batch = await pending;
		assert.deepEqual(
			batch.map((r) => r.preview.value),
			[42, 12],
		);
		assert.equal(vis.slots.size, 0);
	},
);
test(
	"a failed slot rejects the whole read without waiting for other slots",
	upstream,
	async (t) => {
		const { view, nodes, vis } = await createView(t);
		const pending = view.read({ nodes });
		vis.recordFailure([...vis.entries()][1].requestId, {
			message: "Expression failed",
		});
		await assert.rejects(
			Promise.race([
				pending,
				Promise.resolve().then(() => {
					throw Error("Still pending");
				}),
			]),
			/Expression failed/,
		);
		assert.equal(vis.slots.size, 0);
	},
);
test(
	"a table visualization reporting only a message cannot become a scalar result",
	upstream,
	async (t) => {
		const { view, nodes, vis } = await createView(t);
		nodes[0].outputs[0].type = "Standard.Table.Table.Table";
		const pending = view.read({ nodes: [nodes[0]] });
		vis.recordResponse(
			[...vis.entries()][0].requestId,
			new TextEncoder().encode(JSON.stringify("not available")),
		);
		await assert.rejects(pending, /Unsupported Enso preview/);
		assert.equal(vis.slots.size, 0);
	},
);
test("installed Enso table renderer maps the complete column-major payload", () => {
	const preview = decodePreview({
		type: "EnsoTableOrColumn",
		header: ["Trips", "Station"],
		all_rows_count: 2,
		data: [
			[384, 212],
			["North", "East"],
		],
	});
	assert.deepEqual(preview.rows[0].cells, [384, "North"]);
});
test("Studio reads real Enso Table and row_count values for their expression IDs", {
	skip: !engine && "Set ENSO_BIN and ENSO_IDE_ROOT to run real visualizations",
	timeout: 180000,
}, async () => {
	const { createFixture } = await import("./fixture.mjs");
	const { trackSource } = await import("./graph.mjs");
	const { openSession } = await import("./session.mjs");
	const source = await trackSource(`from Standard.Base import all
from Standard.Table import all

main =
    trips = Table.new [["Trips", [384, 212, 161, 98]], ["Station", ["North", "East", "West", "South"]]]
    lookup = Table.new [["Region", ["North", "South"]], ["SKU", [10, 20]]]
    count = trips.row_count
    count + 0
`);
	const fixture = await createFixture(engine, undefined, source);
	try {
		const session = await openSession({ engine, project: fixture.project });
		try {
			await session.executionComplete;
			const graph = await projectGraph(session.file.content, {
				graphId: crypto.randomUUID(),
				revision: 0,
				types: session.types,
			});
			const view = await openResults(session);
			try {
				const results = await view.read(graph);
				const byName = (name) =>
					results.find(
						(r) =>
							r.output.nodeId === graph.nodes.find((n) => n.name === name).id,
					)?.preview;
				assert.equal(byName("count")?.value, 4);
				assert.equal(byName("trips")?.rowCount, 4);
				const trips = graph.nodes.find((n) => n.name === "trips");
				const { discoverMethods } = await import("./discovery.mjs");
				const context = {
					kind: "append",
					producer: { nodeId: trips.id, portId: trips.outputs[0].id },
				};
				const components = discoverMethods(session, graph, {
					graphId: graph.graphId,
					revision: 0,
					context,
				}).components;
				const filter = components.find((c) => c.name === "filter");
				assert.ok(filter);
				const widgets = await view.widgets(trips.id, filter);
				const column = widgets.find((w) => w.name === "column");
				assert.equal(column.editor.kind, "single");
				assert.ok(column.editor.choices.some((c) => c.label === "Station"));
				assert.ok(
					widgets
						.find((w) => w.name === "filter")
						.editor.choices.some((c) => c.value === "..Greater"),
				);

				const join = components.find((c) => c.name === "join");
				const joinWidgets = await view.widgets(trips.id, join, undefined, {
					ids: { right: graph.nodes.find((n) => n.name === "lookup").id },
				});
				const keys = joinWidgets
					.find((w) => w.name === "on")
					.editor.item.choices.find((c) => c.value === "..Equals").parameters;
				const labels = (name) =>
					keys.find((k) => k.name === name).editor.choices.map((c) => c.label);
				assert.deepEqual(labels("right"), ["Region", "SKU"]);
				assert.deepEqual(labels("left"), ["Trips", "Station"]);
				assert.equal(
					joinWidgets.find((w) => w.name === "on").editor.kind,
					"list",
				);
				assert.ok(
					joinWidgets
						.find((w) => w.name === "join_kind")
						.editor.choices.some((c) => c.value === "..Inner"),
				);
				assert.deepEqual(byName("trips").rows[0].cells, [384, "North"]);
			} finally {
				view.close();
			}
		} finally {
			await session.close();
		}
	} finally {
		await fixture.close();
	}
});

test("table visualization data becomes an SDK table with profiled rows", () => {
	const result = decodePreview({
		kind: "grid",
		columns: [{ name: "Trips" }, { name: "Stop" }],
		row_count: 2,
		data: [
			[3, 7],
			["A", "B"],
		],
	});
	assert.equal(result.kind, "table");
	assert.deepEqual(
		result.columns.map((c) => c.label),
		["Trips", "Stop"],
	);
	assert.deepEqual(
		result.rows.map((r) => r.cells),
		[
			[3, "A"],
			[7, "B"],
		],
	);
	assert.equal(result.profiles[0].mean, 5);
	assert.deepEqual(decodePreview(2), { kind: "scalar", value: 2 });
});

test("partial, failed and non-primitive visualizations never become misleading profiles", () => {
	const grid = {
		kind: "grid",
		columns: [{ name: "a" }],
		row_count: 1,
		data: [[0]],
	};
	for (const invalid of [
		{ ...grid, data: null },
		{ ...grid, data: [[{}]] },
		{ ...grid, row_count: 2 },
		{ ...grid, kind: "error" },
		{ ...grid, columns: [] },
		{ ...grid, columns: [{}] },
		null,
		Infinity,
	]) {
		assert.throws(() => decodePreview(invalid), /Unsupported Enso preview/);
	}
});
test(
	"cancelling preview reads preserves the abort reason and releases slots",
	upstream,
	async (t) => {
		const { view, nodes, vis } = await createView(t);
		const controller = new AbortController();
		const pending = view.read({ nodes }, controller.signal);
		controller.abort();
		view.close();
		await assert.rejects(pending, (e) => e === controller.signal.reason);
		assert.equal(vis.slots.size, 0);
	},
);
test(
	"abort interrupts a pending read before awaited teardown reports provider failure",
	upstream,
	async (t) => {
		const { view, nodes, provider } = await createView(t);
		const controller = new AbortController();
		provider.destroy = () => {
			throw Error("provider teardown failed");
		};
		const read = view.read({ nodes }, controller.signal);
		controller.abort();
		try {
			await assert.rejects(
				Promise.race([
					read,
					new Promise((_, reject) =>
						setTimeout(() => reject(Error("still pending")), 200),
					),
				]),
				(error) => error === controller.signal.reason,
			);
			assert.throws(() => view.close(), /provider teardown failed/);
		} finally {
			provider.destroy = () => {};
			view.close();
		}
	},
);

test(
	"a disconnected visualization retries failed destruction until it succeeds",
	upstream,
	async (t) => {
		const { view, nodes, provider } = await createView(t);
		let attempts = 0;
		provider.destroy = () => {
			if (++attempts === 1) throw Error("busy");
		};
		const pending = view.read({ nodes });
		provider.emit("connection-close");
		await assert.rejects(pending, /session closed/);
		await assert.rejects(view.read({ nodes }), /session closed/);
		assert.throws(() => view.close(), /busy/);
		view.close();
		view.close();
		assert.equal(attempts, 2);
	},
);
test(
	"a transient connection failure before the first sync cannot publish partial slots",
	upstream,
	async (t) => {
		const { view, nodes, provider, vis } = await createView(t);
		provider.synced = false;
		const controller = new AbortController();
		const pending = view.read({ nodes }, controller.signal);
		pending.catch(() => {});
		try {
			assert.equal(vis.slots.size, 0);
			provider.emit("connection-close");
			provider.synced = true;
			provider.emit("sync", true);
			await new Promise((resolve) => setImmediate(resolve));
			assert.equal(vis.slots.size, 2);
			controller.abort();
			await assert.rejects(
				pending,
				(error) => error === controller.signal.reason,
			);
			assert.equal(vis.slots.size, 0);
		} finally {
			controller.abort();
		}
	},
);

for (const phase of ["sync", "pending", "partial"])
	test("preview deadline labels " + phase, upstream, async (t) => {
		const { view, nodes, vis, provider } = await createView(t);
		t.mock.timers.enable({ apis: ["setTimeout"] });
		provider.synced = phase !== "sync";
		const read = view.read({ nodes });
		if (phase === "partial")
			vis.recordResponse(
				[...vis.slots.keys()][0],
				new TextEncoder().encode("42"),
			);
		t.mock.timers.tick(30000);
		await assert.rejects(read, { code: "visualization timeout: " + phase });
	});

test("file preview displays only a validated file path for File outputs", () => {
	const file = { type: "File", constructor: "new", path: "C:/Data/orders.csv" };
	const type = "Standard.Base.System.File.File";
	assert.deepEqual(decodePreview(file, type), {
		kind: "scalar",
		value: file.path,
	});
	for (const other of [undefined, "Standard.Base.Data.Text.Text"])
		assert.throws(() => decodePreview(file, other), /Unsupported/);
	for (const invalid of [
		{ ...file, path: 42 },
		{ ...file, constructor: "other" },
	])
		assert.throws(() => decodePreview(invalid, type), /Unsupported/);
});
