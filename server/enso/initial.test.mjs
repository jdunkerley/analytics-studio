import assert from "node:assert/strict";
import test from "node:test";
import * as session from "./session.mjs";

test("startup keeps streamed suggestions before an empty reply and reconciles versions", () => {
	const table = {
		type: "method",
		module: "Standard.Table.Table",
		name: "take",
		arguments: [],
	};
	const early = { id: 1, type: "Add", suggestion: table };
	const buffered = [{ currentVersion: 6, updates: [early] }];
	const db = session.initialSuggestions(
		{ currentVersion: 6, entries: [] },
		buffered,
	);
	assert.equal(db.entries.get(1).suggestion, table);
	db.merge({ currentVersion: 6, updates: [{ ...early, id: 2 }] });
	db.merge({ currentVersion: 7, updates: [{ type: "Remove", id: 1 }] });
	db.merge(buffered[0]);
	assert.deepEqual([...db.entries.keys()], [2]);
	const newer = session.initialSuggestions(
		{ currentVersion: 9, entries: [{ id: 3, suggestion: table }] },
		buffered,
	);
	assert.deepEqual([...newer.entries.keys()], [3]);
});
test("method updates preserve the original snapshot and apply ordered argument and field patches", () => {
	const suggestion = {
		type: "method",
		name: "sample",
		module: "local.Studio.Main",
		documentation: "old",
		arguments: [{ name: "x", reprType: "Integer" }],
	};
	const db = session.initialSuggestions(
		{ currentVersion: 1, entries: [{ id: 3, suggestion }] },
		[],
	);
	db.merge({
		currentVersion: 2,
		updates: [
			{
				type: "Modify",
				id: 3,
				documentation: { tag: "Remove" },
				returnType: { tag: "Set", value: "Table" },
				arguments: [
					{ type: "Modify", index: 0, name: { tag: "Set", value: "count" } },
					{ type: "Add", index: 1, argument: { name: "skip" } },
					{ type: "Remove", index: 1 },
				],
			},
		],
	});
	assert.deepEqual(db.entries.get(3).suggestion, {
		type: "method",
		name: "sample",
		module: "local.Studio.Main",
		returnType: "Table",
		arguments: [{ name: "count", reprType: "Integer" }],
	});
	assert.equal(suggestion.arguments[0].name, "x");
	assert.equal(suggestion.documentation, "old");
});
test("a live gap hides stale methods until a fresh snapshot and queued updates reconcile", async () => {
	const load = Promise.withResolvers();
	const entry = (id) => ({
		id,
		suggestion: { module: "local.Studio.Main", name: String(id) },
	});
	const index = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [entry(1)] }, []),
		() => load.promise,
	);
	const refresh = index.receive({
		currentVersion: 3,
		updates: [{ type: "Add", ...entry(3) }],
	});
	assert.equal(index.snapshot, undefined);
	index.receive({ currentVersion: 4, updates: [{ type: "Remove", id: 2 }] });
	load.resolve({ currentVersion: 3, entries: [entry(2), entry(3)] });
	await refresh;
	assert.deepEqual(index.snapshot, { currentVersion: 4, entries: [entry(3)] });
});
test("search versions change with every batch that rebuilds the index", async () => {
	const entry = (id, name) => ({
		id,
		suggestion: {
			type: "method",
			module: "Demo.Tables",
			name,
			selfType: "Demo.Tables.Table",
			arguments: [],
		},
	});
	const live = session.liveSuggestions(
		session.initialSuggestions(
			{ currentVersion: 1, entries: [entry(1, "first")] },
			[],
		),
		async () => ({ currentVersion: 0, entries: [] }),
		() => false,
	);
	const before = live.suggestionVersion;
	await live.receive({ currentVersion: 5, updates: [] });
	const reset = live.suggestionVersion;
	assert.notEqual(reset, before);
	await live.receive({
		currentVersion: 6,
		updates: [{ type: "Add", ...entry(2, "second") }],
	});
	assert.notEqual(live.suggestionVersion, reset);
	live.stop();
});

test("failed suggestion refresh never publishes a partial index", async () => {
	for (const load of [
		async () => {
			throw Error("offline");
		},
		async () => ({ currentVersion: 5, entries: [] }),
	]) {
		const index = session.liveSuggestions(
			session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
			load,
		);
		await index.receive({ currentVersion: 5, updates: [] });
		assert.equal(index.snapshot, undefined);
	}
});
test("one project notification can advance several versions", async () => {
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 6, entries: [] }, []),
		() => {
			throw Error("unexpected refresh");
		},
	);
	await db.receive({
		currentVersion: 9,
		updates: [1, 2, 3].map((id) => ({
			type: "Add",
			id,
			suggestion: { module: "local.Studio.Main", name: String(id) },
		})),
	});
	assert.equal(db.snapshot?.entries.length, 3);
});
test("an authoritative snapshot already includes same-version argument insertions", async () => {
	const arg = { name: "count" };
	const fresh = {
		currentVersion: 4,
		entries: [{ id: 1, suggestion: { arguments: [arg] } }],
	};
	const batch = {
		currentVersion: 4,
		updates: [
			{
				id: 1,
				type: "Modify",
				arguments: [{ type: "Add", index: 0, argument: arg }],
			},
		],
	};
	const gate = Promise.withResolvers();
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
		() => gate.promise,
	);
	const before = db.controlVersion;
	const pending = db.receive({ currentVersion: 3, updates: [] });
	assert.match(db.controlVersion, /^loading:/);
	await db.receive(batch);
	gate.resolve(fresh);
	await pending;
	assert.match(db.controlVersion, /^ready:/);
	assert.notEqual(db.controlVersion, before);
	assert.deepEqual(db.snapshot, fresh);
	assert.deepEqual(
		[...session.initialSuggestions(fresh, [batch]).entries.values()],
		fresh.entries,
	);
});
test("a malformed live argument edit invalidates discovery", async () => {
	const initial = {
		currentVersion: 1,
		entries: [{ id: 1, suggestion: { arguments: [] } }],
	};
	const db = session.liveSuggestions(
		session.initialSuggestions(initial, []),
		() => {
			throw Error("offline");
		},
	);
	await db.receive({
		currentVersion: 2,
		updates: [
			{ id: 1, type: "Modify", arguments: [{ type: "Remove", index: 3 }] },
		],
	});
	assert.equal(db.snapshot, undefined);
});
test("malformed notifications and argument additions fail closed", async () => {
	for (const updates of [
		undefined,
		[{ type: "Bogus" }],
		[{ type: "Modify", id: 1, arguments: [{ type: "Add", index: 0 }] }],
	]) {
		const db = session.liveSuggestions(
			session.initialSuggestions(
				{
					currentVersion: 6,
					entries: [{ id: 1, suggestion: { arguments: [] } }],
				},
				[],
			),
			() => {
				throw Error("offline");
			},
		);
		await db.receive({ currentVersion: 7, updates });
		assert.equal(db.snapshot, undefined);
	}
});
test("initial buffering rejects uncovered version gaps", () => {
	const initial = {
		currentVersion: 6,
		entries: [{ id: 1, suggestion: { arguments: [] } }],
	};
	const db = session.initialSuggestions(initial, [
		{ currentVersion: 20, updates: [{ type: "Remove", id: 1 }] },
	]);
	assert.equal(db.invalid, true);
});
test("an empty refresh rebuilds from streamed entries without stale results", async () => {
	const old = {
		currentVersion: 6,
		entries: [{ id: 1, suggestion: { name: "old" } }],
	};
	const db = session.liveSuggestions(
		session.initialSuggestions(old, []),
		async () => ({ currentVersion: 0, entries: [] }),
	);
	await db.receive({ currentVersion: 20, updates: [] });
	assert.equal(db.snapshot, undefined);
	await db.receive({
		currentVersion: 1,
		updates: [
			{
				id: 2,
				type: "Add",
				suggestion: {
					name: "take",
					type: "method",
					module: "Standard.Table.Table",
					arguments: [],
				},
			},
		],
	});
	await db.receive({
		currentVersion: 1,
		updates: [...coreMethods(), tableNew()],
	});
	assert.deepEqual(
		db.snapshot?.entries.filter((e) => e.id < 100),
		[
			{
				id: 2,
				suggestion: {
					name: "take",
					type: "method",
					module: "Standard.Table.Table",
					arguments: [],
				},
			},
		],
	);
});
test("invalid snapshot versions and non-text parameter types cannot enter discovery", async () => {
	const entries = [{ id: 1, suggestion: { arguments: [] } }];
	assert.equal(session.initialSuggestions({ entries }, []).invalid, true);
	const db = session.liveSuggestions(
		session.initialSuggestions({ entries, currentVersion: 1 }, []),
		async () => {
			throw Error("no refresh");
		},
	);
	await db.receive({
		currentVersion: 2,
		updates: [
			{
				type: "Modify",
				id: 1,
				arguments: [
					{ type: "Add", index: 0, argument: { name: "count", reprType: 2 } },
				],
			},
		],
	});
	assert.equal(db.snapshot, undefined);
});
test("streamed rebuild can keep the old engine version counter", async () => {
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions(
			{ currentVersion: 6, entries: [{ id: 1, suggestion: { name: "old" } }] },
			[],
		),
		async () => {
			loads++;
			return { currentVersion: 0, entries: [] };
		},
	);
	await db.receive({ currentVersion: 20, updates: [] });
	for (const id of [21, 22])
		await db.receive({
			currentVersion: id,
			updates: [
				{
					type: "Add",
					id,
					suggestion: {
						name: "take",
						type: "method",
						module: "Standard.Table.Table",
						arguments: [],
					},
				},
			],
		});
	await db.receive({
		currentVersion: 22,
		updates: [...coreMethods(), tableNew()],
	});
	assert.equal(loads, 1);
	assert.deepEqual(
		db.snapshot.entries.filter((e) => e.id < 100).map((e) => e.id),
		[21, 22],
	);
});
for (const streamed of [false, true]) {
	test(`version zero establishes a baseline (streamed: ${streamed})`, async () => {
		const entry = { id: 1, suggestion: { name: "old" } };
		const index = session.initialSuggestions(
			{ currentVersion: 0, entries: streamed ? [] : [entry] },
			[],
		);
		let loads = 0;
		const db = session.liveSuggestions(index, async () => {
			loads++;
			return { currentVersion: 3, entries: [{ ...entry, id: 2 }] };
		});
		if (streamed)
			await db.receive({
				currentVersion: 0,
				updates: [{ type: "Add", ...entry }],
			});
		await db.receive({
			currentVersion: 3,
			updates: [{ type: "Remove", id: 1 }],
		});
		assert.equal(loads, 1);
		assert.deepEqual(
			db.snapshot.entries.map((e) => e.id),
			[2],
		);
	});
}

test("a large live batch cannot hide a skipped removal", async () => {
	const index = session.initialSuggestions(
		{
			currentVersion: 10,
			entries: [{ id: 1, suggestion: { name: "removed" } }],
		},
		[],
	);
	const db = session.liveSuggestions(index, async () => ({
		currentVersion: 12,
		entries: [{ id: 2, suggestion: { name: "current" } }],
	}));
	await db.receive({
		currentVersion: 12,
		updates: [2, 3].map((id) => ({
			id,
			type: "Add",
			suggestion: { name: "added" },
		})),
	});
	assert.deepEqual(
		db.snapshot.entries.map((e) => e.id),
		[2],
	);
});
test("rebuilding ignores notifications before an unversioned reset and waits for Table", async () => {
	const gate = Promise.withResolvers();
	let dispatch;
	const db = session.liveSuggestions(
		session.initialSuggestions(
			{ currentVersion: 2, entries: [{ id: 1, suggestion: { name: "old" } }] },
			[],
		),
		(reply) => {
			dispatch = reply;
			return gate.promise;
		},
	);
	const pending = db.receive({ currentVersion: 10, updates: [] });
	const add = (id, module) =>
		db.receive({
			currentVersion: id,
			updates: [
				{
					id,
					type: "Add",
					suggestion: { module, name: "take", type: "method", arguments: [] },
				},
			],
		});
	await add(11, "Standard.Table.Table");
	const reset = { currentVersion: 0, entries: [] };
	dispatch?.(reset);
	gate.resolve(reset);
	const first = add(1, "Standard.Base");
	await pending;
	await first;
	assert.equal(db.snapshot, undefined);
	await add(2, "Standard.Table.Table");
	await db.receive({
		currentVersion: 2,
		updates: [...coreMethods(), tableNew()],
	});
	assert.deepEqual(
		db.snapshot.entries.filter((e) => e.id < 100).map((e) => e.id),
		[1, 2],
	);
});
test("reject malformed parent metadata before walking the hierarchy", () => {
	const index = session.initialSuggestions(
		{
			currentVersion: 1,
			entries: [{ id: 1, suggestion: { type: "type", parentType: 123 } }],
		},
		[],
	);
	assert.equal(index.invalid, true);
});

test("project module inserts and modifications can advance per entry", async () => {
	const entries = [1, 2].map((id) => ({
		id,
		suggestion: { module: "local.Studio.Main", name: "project" },
	}));
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 7, entries }, []),
		async () => {
			throw Error("unexpected refresh");
		},
	);
	await db.receive({
		currentVersion: 9,
		updates: entries.map(({ id }) => ({
			id,
			type: "Modify",
			documentation: { tag: "Set", value: "new" },
		})),
	});
	assert.equal(db.snapshot?.currentVersion, 9);
	await db.receive({
		currentVersion: 11,
		updates: [3, 4].map((id) => ({
			type: "Add",
			id,
			suggestion: { module: "local.Studio.Main", name: "project" },
		})),
	});
	assert.equal(db.snapshot?.currentVersion, 11);
});

test("library jumps invalidate startup and queued refreshes", async () => {
	const snapshot = {
		currentVersion: 10,
		entries: [{ id: 1, suggestion: { name: "removed" } }],
	};
	const jump = {
		currentVersion: 12,
		updates: [2, 3].map((id) => ({
			id,
			type: "Add",
			suggestion: { module: "Standard.Base" },
		})),
	};
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
		async () => snapshot,
	);
	const pending = db.receive({ currentVersion: 9, updates: [] });
	await db.receive(jump);
	await pending;
	assert.equal(db.snapshot, undefined);
	assert.equal(session.initialSuggestions(snapshot, [jump]).invalid, true);
});
test("invalid reexports cannot enter discovery", () => {
	assert.equal(
		session.initialSuggestions(
			{
				currentVersion: 1,
				entries: [{ id: 1, suggestion: { reexports: "bad" } }],
			},
			[],
		).invalid,
		true,
	);
});

test("a project update can modify a binding introduced earlier in the batch", () => {
	const db = session.initialSuggestions({ currentVersion: 2, entries: [] }, [
		{
			currentVersion: 4,
			updates: [
				{
					type: "Add",
					id: 1,
					suggestion: { module: "local.Studio.Main", name: "main" },
				},
				{ type: "Modify", id: 1, documentation: { tag: "Set", value: "doc" } },
			],
		},
	]);
	assert.equal(db.invalid, false);
});

test("a synthetic reexport must not conceal a skipped project removal", () => {
	const updates = [1, 2, 3, 4].map((id) => ({
		type: "Add",
		id,
		suggestion: { module: "local.Studio.Main" },
	}));
	updates.push({
		type: "Modify",
		id: 2,
		reexport: { tag: "Set", value: "local.Studio.Main" },
	});
	for (const currentVersion of [6, 7]) {
		const db = session.initialSuggestions(
			{
				currentVersion: 2,
				entries: [{ id: 10, suggestion: { name: "removed" } }],
			},
			[{ currentVersion, updates }],
		);
		assert.equal(db.invalid, currentVersion === 7);
	}
});
test("startup discards old Table entries at a zero reset before the next notification", async () => {
	const buffered = [
		{
			currentVersion: 12,
			updates: [
				{
					type: "Add",
					id: 1,
					suggestion: {
						name: "old",
						module: "Standard.Table.Table",
						type: "method",
						arguments: [],
					},
				},
			],
		},
	];
	const { index: db } = await session.startupSuggestions(
		async (_method, _params, dispatch) => {
			const reset = { currentVersion: 0, entries: [] };
			dispatch(reset);
			buffered.push({
				currentVersion: 1,
				updates: [{ type: "Add", id: 2, suggestion: { name: "current" } }],
			});
			return reset;
		},
		buffered,
	);
	assert.deepEqual([...db.entries.keys()], [2]);
});

test("a scalar project recovers without Table", async () => {
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
		async () => ({ currentVersion: 0, entries: [] }),
		() => false,
	);
	await db.receive({ currentVersion: 5, updates: [] });
	await db.receive({
		currentVersion: 1,
		updates: [
			{
				type: "Add",
				id: 1,
				suggestion: {
					module: "local.Studio.Main",
					name: "main",
					type: "method",
					arguments: [],
				},
			},
		],
	});
	assert.equal(db.snapshot?.currentVersion, 1);
});
for (const phase of ["startup", "refresh"])
	test(
		phase + " applies same-version updates only after snapshot dispatch",
		async () => {
			const snapshot = {
				currentVersion: 10,
				entries: [{ id: 1, suggestion: { name: "initial" } }],
			};
			const batch = (id) => ({
				currentVersion: 10,
				updates: [{ id, type: "Add", suggestion: { name: "entry" } }],
			});
			const rpc = (onUpdate, reply) => {
				onUpdate(batch(2));
				reply(snapshot);
				onUpdate(batch(3));
				return snapshot;
			};
			if (phase === "startup") {
				const buffer = [];
				const { index } = await session.startupSuggestions(
					(_m, _p, reply) => rpc((b) => buffer.push(b), reply),
					buffer,
				);
				assert.deepEqual([...index.entries.keys()], [1, 3]);
			} else {
				const live = session.liveSuggestions(
					session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
					(reply) => rpc(live.receive, reply),
				);
				await live.receive({ currentVersion: 9, updates: [] });
				assert.deepEqual(
					live.snapshot.entries.map((e) => e.id),
					[1, 3],
				);
			}
		},
	);

function coreMethods() {
	return ["Standard.Base.Data.Numbers", "local.Studio.Main"].map(
		(module, i) => ({
			type: "Add",
			id: 100 + i,
			suggestion: {
				module,
				name: i ? "main" : "compare",
				type: "method",
				selfType: i ? module : module + ".Number",
				arguments: [],
			},
		}),
	);
}
test("Table arriving first leaves the picker refreshing until Number and project methods arrive", async () => {
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
		async () => ({ currentVersion: 0, entries: [] }),
	);
	await db.receive({ currentVersion: 8, updates: [] });
	await db.receive({
		currentVersion: 1,
		updates: [
			{
				id: 1,
				type: "Add",
				suggestion: {
					type: "method",
					module: "Standard.Table.Table",
					name: "take",
					arguments: [],
				},
			},
		],
	});
	assert.equal(db.refreshing, true);
	assert.equal(db.snapshot, undefined);
	const [number, project] = coreMethods();
	await db.receive({ currentVersion: 2, updates: [number, tableNew()] });
	assert.equal(db.snapshot, undefined);
	await db.receive({ currentVersion: 3, updates: [project] });
	assert.equal(db.snapshot.entries.length, 4);
});

test("confirmed import changes recheck a streamed reset even without another batch", async () => {
	let table = true;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
		async () => ({ currentVersion: 0, entries: [] }),
		() => table,
	);
	await db.receive({ currentVersion: 5, updates: [] });
	const [, project] = coreMethods();
	await db.receive({ currentVersion: 1, updates: [project] });
	assert.equal(db.refreshing, true);
	table = false;
	assert.equal(db.refreshing, false);
	assert.equal(db.snapshot?.currentVersion, 1);
	table = true;
	assert.equal(db.snapshot, undefined);
	assert.equal(db.refreshing, true);
});
test("a gap during recovery requests one newer snapshot even if the stream goes quiet", async () => {
	const gate = Promise.withResolvers();
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
		async () =>
			++loads === 1
				? gate.promise
				: {
						currentVersion: 12,
						entries: [{ id: 2, suggestion: { name: "current" } }],
					},
	);
	const recovering = db.receive({ currentVersion: 8, updates: [] });
	await db.receive({
		currentVersion: 12,
		updates: [{ id: 2, type: "Add", suggestion: { module: "Standard.Base" } }],
	});
	gate.resolve({
		currentVersion: 10,
		entries: [{ id: 1, suggestion: { name: "old" } }],
	});
	await recovering;
	assert.equal(loads, 2);
	assert.equal(db.snapshot?.entries[0].id, 2);
});

test("a streamed reset can report the same version for a project batch and concurrent Table load", async () => {
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
		async () => {
			loads++;
			return { currentVersion: 0, entries: [] };
		},
	);
	await db.receive({ currentVersion: 8, updates: [] });
	const [number, project] = coreMethods();
	await db.receive({ currentVersion: 10, updates: [number] });
	const additions = [
		project,
		...[1, 2, 3, 4].map((id) => ({
			id,
			type: "Add",
			suggestion: { module: "local.Studio.Main" },
		})),
	];
	await db.receive({
		currentVersion: 16,
		updates: [
			...additions,
			{
				id: 1,
				type: "Modify",
				reexport: { tag: "Set", value: "local.Studio.Main" },
			},
		],
	});
	assert.equal(db.snapshot, undefined);
	await db.receive({
		currentVersion: 16,
		updates: [
			tableNew(),
			{
				id: 5,
				type: "Add",
				suggestion: {
					type: "method",
					name: "take",
					arguments: [],
					module: "Standard.Table.Table",
				},
			},
		],
	});
	assert.equal(loads, 1);
	assert.equal(db.snapshot?.entries.length, 8);
});

test("adding Table after scalar startup waits for streamed methods without a gap", async () => {
	const [, project] = coreMethods();
	let table = false;
	const { index } = await session.startupSuggestions(
		async () => ({ currentVersion: 0, entries: [] }),
		[{ currentVersion: 1, updates: [project] }],
	);
	const db = session.liveSuggestions(
		index,
		async () => assert.fail("unexpected reset"),
		() => table,
		true,
	);
	assert.equal(db.snapshot?.currentVersion, 1);
	table = true;
	assert.equal(db.refreshing, true);
	assert.equal(db.snapshot, undefined);
	await db.receive({ currentVersion: 2, updates: [coreMethods()[0]] });
	await db.receive({
		currentVersion: 3,
		updates: concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
	});
	assert.equal(db.snapshot, undefined);
	const unsupported = tableNew();
	unsupported.id = 104;
	unsupported.suggestion.arguments = [];
	await db.receive({ currentVersion: 4, updates: [unsupported] });
	assert.equal(db.snapshot, undefined);
	await db.receive({ currentVersion: 5, updates: [tableNew()] });
	const { methods } = await import("./discovery.mjs");
	const { supported } = await import("./commands.mjs");
	assert.equal(
		methods(db.snapshot, {
			modules: ["Standard.Table.Table"],
			sources: true,
		}).find((d) => supported(d, true))?.label,
		"Table.new",
	);
});
function tableNew() {
	return {
		type: "Add",
		id: 103,
		suggestion: {
			type: "method",
			name: "new",
			isStatic: true,
			module: "Standard.Table.Table",
			selfType: "Standard.Table.Table.Table",
			arguments: [
				{
					name: "columns",
					reprType:
						"Standard.Base.Data.Vector.Vector Standard.Base.Data.Vector.Vector | Standard.Table.Column.Column",
				},
			],
		},
	};
}
test("constructor metadata requires an argument list", () => {
	assert.equal(
		session.initialSuggestions(
			{
				currentVersion: 1,
				entries: [
					{
						id: 1,
						suggestion: {
							type: "constructor",
							module: "Example",
							name: "Choice",
						},
					},
				],
			},
			[],
		).invalid,
		true,
	);
});
function concurrentBatches(reverse) {
	const [number, project] = coreMethods();
	const main = {
		currentVersion: 16,
		updates: [
			project,
			...[1, 2, 3, 4].map((id) => ({
				id,
				type: "Add",
				suggestion: { module: "local.Studio.Main" },
			})),
		],
	};
	const table = {
		currentVersion: 16,
		updates: [
			tableNew(),
			{
				id: 5,
				type: "Add",
				suggestion: {
					type: "method",
					name: "take",
					arguments: [],
					module: "Standard.Table.Table",
				},
			},
		],
	};
	return [
		{ currentVersion: 10, updates: [number] },
		...(reverse ? [table, main] : [main, table]),
	];
}
for (const reverse of [false, true]) {
	test(
		"startup reconciles concurrent batches, reversed=" + reverse,
		async () => {
			const buffer = [];
			const reset = { currentVersion: 0, entries: [] };
			const { index } = await session.startupSuggestions(
				async (_m, _p, reply) => {
					reply(reset);
					buffer.push(...concurrentBatches(reverse).slice(0, 2));
					return reset;
				},
				buffer,
			);
			assert.equal(index.invalid, false);
			assert.equal(index.pendingVersion, 16);
			index.merge(concurrentBatches(reverse)[2]);
			assert.equal(index.invalid, false);
			assert.equal(index.entries.size, 8);
		},
	);
	test(
		"buffered refresh reconciles concurrent batches, reversed=" + reverse,
		async () => {
			let loads = 0;
			const db = session.liveSuggestions(
				session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
				async (reply) => {
					loads++;
					const reset = { currentVersion: 0, entries: [] };
					reply(reset);
					for (const b of concurrentBatches(reverse)) db.receive(b);
					return reset;
				},
			);
			await db.receive({ currentVersion: 8, updates: [] });
			assert.equal(loads, 1);
			assert.equal(db.snapshot?.entries.length, 8);
		},
	);
}
test("quiet stream after a held project batch triggers bounded recovery", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 2, entries: [] }, []),
		async () =>
			++loads === 1
				? { currentVersion: 0, entries: [] }
				: {
						currentVersion: 16,
						entries: [{ id: 11, suggestion: { name: "new" } }],
					},
	);
	await db.receive({ currentVersion: 8, updates: [] });
	for (const batch of concurrentBatches(false).slice(0, 2))
		await db.receive(batch);
	t.mock.timers.tick(30001);
	await Promise.resolve();
	assert.equal(loads, 2);
	assert.equal(db.snapshot?.entries[0].id, 11);
});

for (const reverse of [true, false])
	test(
		"replace a known project method during a concurrent library load, reversed=" +
			reverse,
		() => {
			const [base, main, table] = concurrentBatches(false);
			const old = {
				id: 41,
				type: "Add",
				suggestion: { module: "local.Studio.Main", name: "old" },
			};
			const replacement = {
				currentVersion: 15,
				updates: [{ type: "Remove", id: 41 }, main.updates[0]],
			};
			const library = { ...table, currentVersion: 15 };
			const db = session.initialSuggestions(
				{ currentVersion: 0, entries: [] },
				[
					base,
					{ currentVersion: 12, updates: [old, { ...old, id: 42 }] },
					...(reverse ? [library, replacement] : [replacement, library]),
				],
			);
			assert.equal(db.invalid, false);
			assert.equal(db.pendingVersion, undefined);
			assert.equal(db.entries.has(41), false);
			assert.ok(db.entries.has(101));
		},
	);
test("unknown Modify triggers bounded resync without a version gap", async () => {
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions(
			{ currentVersion: 1, entries: [{ id: 1, suggestion: { name: "old" } }] },
			[],
		),
		async () => {
			loads++;
			return {
				currentVersion: 2,
				entries: [{ id: 3, suggestion: { name: "new" } }],
			};
		},
	);
	const pending = db.receive({
		currentVersion: 2,
		updates: [
			{
				type: "Modify",
				id: 3,
				documentation: { tag: "Set", value: "updated" },
			},
		],
	});
	assert.equal(db.refreshing, true);
	assert.equal(db.snapshot, undefined);
	await pending;
	assert.equal(loads, 1);
	assert.equal(db.snapshot?.entries[0].id, 3);
});

test("startup retries one skipped removal with a newer snapshot", async () => {
	const changes = [
		{ currentVersion: 13, updates: [{ id: 1, type: "Remove" }] },
	];
	for (const repair of [true, false]) {
		let calls = 0;
		const request = async () =>
			++calls === 2 && repair
				? {
						currentVersion: 13,
						entries: [{ id: 2, suggestion: { name: "current" } }],
					}
				: {
						currentVersion: 10,
						entries: [{ id: 1, suggestion: { name: "stale" } }],
					};
		const result = session.startupSuggestions(request, [...changes]);
		if (repair) assert.deepEqual([...(await result).index.entries.keys()], [2]);
		else await assert.rejects(result, /Incomplete/);
		assert.equal(calls, 2);
	}
});

test("a stale populated snapshot retries against the observed version", async () => {
	let loads = 0;
	const entries = [{ id: 1, suggestion: { name: "current" } }];
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries }, []),
		async () => ({ entries, currentVersion: ++loads === 1 ? 2 : 8 }),
	);
	await db.receive({ currentVersion: 8, updates: [] });
	assert.equal(db.snapshot?.currentVersion, 8);
	assert.equal(loads, 2);
});
test("a second startup hold waits for its matching library until the startup deadline", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	let loads = 0,
		second = 0;
	const updates = [];
	const [base, main, table] = concurrentBatches(false);
	const db = await session.waitForSuggestions(
		async (_m, _p, reply) => {
			loads++;
			second = Date.now();
			const reset = { currentVersion: 0, entries: [] };
			reply(reset);
			updates.push(base, main);
			return reset;
		},
		updates,
		new AbortController().signal,
		() => true,
		async () => {
			t.mock.timers.tick(100);
			if (loads === 2 && Date.now() - second >= 1500) updates.push(table);
			assert.ok(Date.now() < 5000);
		},
	);
	assert.equal(loads, 2);
	assert.equal(db.entries.size, 8);
});

test("startup hands off before the next microtask can remove an entry", async () => {
	const updates = [];
	let receive = (batch) => updates.push(batch);
	const index = await session.waitForSuggestions(
		async () => ({
			currentVersion: 1,
			entries: [{ id: 7, suggestion: { name: "old" } }],
		}),
		updates,
		new AbortController().signal,
		() => {
			queueMicrotask(() =>
				receive({ currentVersion: 1, updates: [{ type: "Remove", id: 7 }] }),
			);
			return true;
		},
		undefined,
		(index) => {
			receive = (batch) => index.merge(batch);
			return index;
		},
	);
	assert.equal(index.entries.has(7), false);
});
test("a new hold after a matching batch has its own retry clock", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const updates = [];
	const [base, main, table] = concurrentBatches(false);
	let loads = 0;
	const db = await session.waitForSuggestions(
		async (_m, _p, reply) => {
			assert.equal(++loads, 1);
			const reset = { currentVersion: 0, entries: [] };
			reply(reset);
			updates.push(base, main);
			return reset;
		},
		updates,
		new AbortController().signal,
		() => true,
		async () => {
			t.mock.timers.tick(100);
			if (Date.now() === 900)
				updates.push(table, {
					currentVersion: 18,
					updates: [
						{
							type: "Add",
							id: 80,
							suggestion: { module: "local.Studio.Main" },
						},
					],
				});
			if (Date.now() === 1200)
				updates.push({
					currentVersion: 18,
					updates: [
						{
							type: "Add",
							id: 81,
							suggestion: { module: "Standard.Table.Table" },
						},
					],
				});
			assert.ok(Date.now() < 2000);
		},
	);
	assert.equal(db.entries.has(81), true);
});

for (const buffered of [true, false])
	test(
		"a stale empty reply needs a fresh snapshot even if another batch reaches the removal version, buffered=" +
			buffered,
		async () => {
			let loads = 0;
			const old = { id: 27, suggestion: { name: "old" } };
			const db = session.liveSuggestions(
				session.initialSuggestions({ currentVersion: 10, entries: [old] }, []),
				async (dispatch) => {
					if (++loads === 2)
						return {
							currentVersion: 20,
							entries: [{ id: 33, suggestion: { name: "current" } }],
						};
					const reply = { currentVersion: 12, entries: [] };
					dispatch(reply);
					if (buffered) {
						db.receive({
							currentVersion: 13,
							updates: [
								...coreMethods(),
								...concurrentBatches(false)[2].updates,
								{ ...old, type: "Add" },
							],
						});
						for (
							let currentVersion = 14;
							currentVersion <= 20;
							currentVersion++
						)
							db.receive({ currentVersion, updates: [] });
					}
					return reply;
				},
			);
			await db.receive({
				currentVersion: 20,
				updates: [{ type: "Remove", id: 27 }],
			});
			assert.equal(loads, 2);
			assert.deepEqual(
				db.snapshot?.entries.map((e) => e.suggestion.name),
				["current"],
			);
		},
	);
test("repeated stale versioned resets fail closed after two requests", async () => {
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 10, entries: [] }, []),
		async () => {
			loads++;
			return { currentVersion: 12, entries: [] };
		},
	);
	await db.receive({ currentVersion: 20, updates: [] });
	assert.equal(loads, 2);
	assert.equal(db.snapshot, undefined);
	assert.equal(db.refreshing, false);
});

test("restricted recovery requires receiver methods without an executable source", async () => {
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
		async () => ({ currentVersion: 0, entries: [] }),
		() => true,
		false,
	);
	await db.receive({ currentVersion: 8, updates: [] });
	const unsupported = tableNew();
	unsupported.suggestion.arguments = [];
	await db.receive({
		currentVersion: 1,
		updates: [
			...coreMethods(),
			...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
			unsupported,
		],
	});
	assert.equal(db.snapshot?.currentVersion, 1);
});

for (const mode of ["editable", "scalar", "restricted"])
	test(
		"populated recovery checks required Table sources: " + mode,
		async () => {
			let requiresTable = mode !== "scalar";
			const entries = [
				...coreMethods(),
				...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
			].map(({ id, suggestion }) => ({ id, suggestion }));
			const db = session.liveSuggestions(
				session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
				async () => ({ currentVersion: 8, entries }),
				() => requiresTable,
				mode !== "restricted",
			);
			await db.receive({ currentVersion: 8, updates: [] });
			if (mode === "scalar") {
				assert.equal(db.snapshot?.currentVersion, 8);
				requiresTable = true;
			}
			if (mode !== "restricted") {
				assert.equal(db.refreshing, true);
				assert.equal(db.snapshot, undefined);
				await db.receive({ currentVersion: 9, updates: [tableNew()] });
			}
			assert.ok(db.snapshot);
		},
	);

test("a valid incomplete index labels its readiness deadline without logging source", async () => {
	const controller = new AbortController();
	const { failureStage } = await import("./transport.mjs");
	await assert.rejects(
		session.waitForSuggestions(
			async () => ({ currentVersion: 1, entries: [] }),
			[],
			controller.signal,
			() => false,
			async () => {
				controller.abort(new DOMException("private", "TimeoutError"));
				controller.signal.throwIfAborted();
			},
		),
		(e) => {
			assert.equal(e.code ?? failureStage(e), "suggestion readiness timeout");
			return true;
		},
	);
});

test("a complete suggestion index with missing card types reports the type deadline", async () => {
	const controller = new AbortController();
	await assert.rejects(
		session.waitForSuggestions(
			async () => ({ currentVersion: 1, entries: [] }),
			[],
			controller.signal,
			() => true,
			async () => {
				controller.abort(new DOMException("private", "TimeoutError"));
				controller.signal.throwIfAborted();
			},
			undefined,
			() => false,
		),
		{ code: "card type readiness timeout" },
	);
});

for (const attempt of [1, 2])
	test("suggestion deadline while loading snapshot " + attempt, async () => {
		const controller = new AbortController();
		const updates = [];
		let loads = 0;
		await assert.rejects(
			session.waitForSuggestions(
				async () => {
					if (++loads === attempt) {
						controller.abort(new DOMException("private", "TimeoutError"));
						controller.signal.throwIfAborted();
					}
					return { currentVersion: 1, entries: [] };
				},
				updates,
				controller.signal,
				() => true,
				async () => {
					updates.push({
						currentVersion: 5,
						updates: [{ type: "Remove", id: 10 }],
					});
				},
				undefined,
				() => loads > 0 && updates.length > 0,
			),
			{ code: "suggestion readiness timeout" },
		);
		assert.equal(loads, attempt);
	});

test("editable recovery accepts a runnable Table constructor", async () => {
	const source = tableNew();
	source.suggestion.type = "constructor";
	source.suggestion.returnType = source.suggestion.selfType;
	delete source.suggestion.selfType;
	delete source.suggestion.isStatic;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
		async () => ({ currentVersion: 0, entries: [] }),
		() => true,
		true,
	);
	await db.refresh();
	await db.receive({
		currentVersion: 1,
		updates: [
			...coreMethods(),
			...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
			source,
		],
	});
	assert.equal(db.snapshot?.currentVersion, 1);
});
test("an import rebuild has its own recovery after a successful retry", async () => {
	let loads = 0,
		required = false;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
		async () => {
			loads++;
			if (loads === 1) return { currentVersion: 0, entries: [] };
			const updates =
				loads === 2
					? coreMethods()
					: [...coreMethods(), ...concurrentBatches(false)[2].updates];
			return {
				currentVersion: loads,
				entries: updates.map(({ id, suggestion }) => ({ id, suggestion })),
			};
		},
		() => required,
		true,
	);
	const unknown = {
		type: "Modify",
		id: 555,
		documentation: { tag: "Set", value: "updated" },
	};
	await db.refresh();
	await db.receive({ currentVersion: 1, updates: [unknown] });
	assert.equal(db.snapshot?.currentVersion, 2);
	required = true;
	assert.equal(db.refreshing, true);
	await db.receive({ currentVersion: 3, updates: [unknown] });
	assert.equal(loads, 3);
	assert.equal(db.snapshot?.currentVersion, 3);
});

test("an incomplete import transition reloads once even without notifications", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	let required = false,
		loads = 0;
	const entries = (updates) =>
		updates.map(({ id, suggestion }) => ({ id, suggestion }));
	const db = session.liveSuggestions(
		session.initialSuggestions(
			{ currentVersion: 1, entries: entries(coreMethods()) },
			[],
		),
		async () => {
			loads++;
			return {
				currentVersion: 2,
				entries: entries([
					...coreMethods(),
					...concurrentBatches(false)[2].updates,
				]),
			};
		},
		() => required,
		true,
	);
	assert.ok(db.snapshot);
	required = true;
	assert.equal(db.snapshot, undefined);
	assert.ok(db.refreshing);
	t.mock.timers.tick(1000);
	await Promise.resolve();
	assert.equal(loads, 1);
	assert.equal(db.snapshot?.currentVersion, 2);
	t.mock.timers.tick(30000);
	assert.equal(loads, 1);
	db.stop();
});

test("quiet startup reloads only the suggestion database once", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	let loads = 0;
	const db = await session.waitForSuggestions(
		async (method) => {
			assert.equal(method, "search/getSuggestionsDatabase");
			return {
				currentVersion: ++loads,
				entries: coreMethods()
					.slice(0, loads)
					.map(({ id, suggestion }) => ({ id, suggestion })),
			};
		},
		[],
		new AbortController().signal,
		(entries) => entries.size === 2,
		async () => {
			t.mock.timers.tick(100);
			assert.ok(Date.now() <= 6000, "quiet startup was never refreshed");
		},
	);
	assert.equal(loads, 2);
	assert.equal(db.entries.size, 2);
});
test("an import added during a snapshot load gets a quiet retry", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	let required = false,
		loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 0, entries: [] }, []),
		async () => {
			const updates =
				++loads === 1
					? coreMethods()
					: [...coreMethods(), ...concurrentBatches(false)[2].updates];
			return {
				currentVersion: loads,
				entries: updates.map(({ id, suggestion }) => ({ id, suggestion })),
			};
		},
		() => required,
		true,
	);
	const loading = db.refresh();
	required = true;
	assert.equal(db.snapshot, undefined);
	await loading;
	// Reading a getter here would schedule the retry and hide a missing recheck.
	t.mock.timers.tick(1000);
	await Promise.resolve();
	assert.equal(loads, 2);
	assert.equal(db.snapshot?.currentVersion, 2);
	db.stop();
});
test("active startup batches keep the quiet retry available past five seconds", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const updates = [];
	let loads = 0;
	const db = await session.waitForSuggestions(
		async () => {
			assert.equal(++loads, 1, "active stream was restarted");
			return { currentVersion: 1, entries: [] };
		},
		updates,
		new AbortController().signal,
		(entries) => entries.size === 3,
		async () => {
			t.mock.timers.tick(3000);
			updates.push({
				currentVersion: updates.length + 2,
				updates: [[...coreMethods(), tableNew()][updates.length]],
			});
			assert.ok(Date.now() <= 9000);
		},
	);
	assert.equal(db.entries.size, 3);
});

for (const present of [true, false])
	test(
		"quiet startup preserves Code with unsupported Table.new present=" +
			present,
		async (t) => {
			t.mock.timers.enable({ apis: ["Date"] });
			const unsupported = tableNew();
			unsupported.suggestion.arguments = [];
			const entries = [
				...coreMethods(),
				...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
				...(present ? [unsupported] : []),
			].map(({ id, suggestion }) => ({ id, suggestion }));
			const db = await session.waitForSuggestions(
				async () => ({ currentVersion: 1, entries }),
				[],
				new AbortController().signal,
				(items, quiet) => session.suggestionsReady(items, true, true, quiet),
				async () => {
					t.mock.timers.tick(100);
					assert.ok(
						Date.now() <= 5100,
						"unsupported signature blocked startup",
					);
				},
			);
			assert.equal(Date.now(), 5000);
			assert.equal(db.entries.has(103), present);
		},
	);
for (const source of ["missing", "unsupported"])
	test(
		"live recovery preserves receiver methods when Table.new is " + source,
		async (t) => {
			t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
			const unsupported = tableNew();
			unsupported.suggestion.arguments = [];
			const entries = [
				...coreMethods(),
				...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
				...(source === "missing" ? [] : [unsupported]),
			].map(({ id, suggestion }) => ({ id, suggestion }));
			const db = session.liveSuggestions(
				session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
				async () => ({ currentVersion: 8, entries }),
				() => true,
				true,
			);
			await db.receive({ currentVersion: 8, updates: [] });
			assert.equal(db.snapshot, undefined);
			t.mock.timers.tick(5000);
			assert.equal(db.snapshot?.currentVersion, 8);
			assert.equal(db.refreshing, false);
			const { methods } = await import("./discovery.mjs");
			const { supported } = await import("./commands.mjs");
			const choices = methods(db.snapshot, {
				sources: true,
				modules: ["Standard.Table.Table"],
			});
			assert.equal(choices.length, source === "missing" ? 0 : 1);
			assert.equal(
				choices.some((d) => supported(d, true)),
				false,
			);
			db.stop();
		},
	);

for (const remaining of [500, 100000])
	test(
		"unrelated traffic cannot block receiver-ready startup with " +
			remaining +
			"ms remaining",
		async (t) => {
			t.mock.timers.enable({ apis: ["Date"] });
			const entries = [
				...coreMethods(),
				...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
			].map(({ id, suggestion }) => ({ id, suggestion }));
			const updates = [];
			const db = await session.waitForSuggestions(
				async () => ({ currentVersion: 1, entries }),
				updates,
				new AbortController().signal,
				(items, settled) =>
					session.suggestionsReady(items, true, true, settled),
				async () => {
					t.mock.timers.tick(100);
					assert.ok(
						Date.now() < remaining && Date.now() <= 5000,
						"source wait exceeded budget",
					);
					updates.push({ currentVersion: 1, updates: [] });
				},
				undefined,
				undefined,
				remaining,
			);
			assert.equal(db.entries.size, entries.length);
		},
	);

for (const timers of ["running", "delayed"])
	test(
		"live batches cannot hold back receiver methods with timers " + timers,
		async (t) => {
			t.mock.timers.enable({
				apis: timers === "running" ? ["Date", "setTimeout"] : ["Date"],
			});
			const entries = [
				...coreMethods(),
				...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
			].map(({ id, suggestion }) => ({ id, suggestion }));
			const db = session.liveSuggestions(
				session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
				async () => ({ currentVersion: 8, entries }),
				() => true,
				true,
			);
			await db.receive({ currentVersion: 8, updates: [] });
			for (let version = 9; version <= 10; version++) {
				t.mock.timers.tick(2000);
				await db.receive({ currentVersion: version, updates: [] });
				assert.equal(db.snapshot, undefined, "source wait ended early");
			}
			// A busy process can deliver this batch before an overdue timer.
			t.mock.timers.tick(timers === "running" ? 1000 : 26000);
			if (timers === "delayed")
				await db.receive({ currentVersion: 11, updates: [] });
			assert.ok(db.snapshot, "receiver methods stayed unavailable");
			await db.receive({
				currentVersion: timers === "running" ? 11 : 12,
				updates: [tableNew()],
			});
			assert.ok(db.snapshot.entries.some(({ id }) => id === 103));
			db.stop();
		},
	);

for (const recovery of ["notification", "quiet"])
	test(
		"a populated refresh missing main recovers after its window by " + recovery,
		async (t) => {
			t.mock.timers.enable({
				apis: recovery === "quiet" ? ["Date", "setTimeout"] : ["Date"],
			});
			const main = coreMethods()[1];
			const entries = [
				coreMethods()[0],
				...concurrentBatches(false)[2].updates.filter((u) => u.id !== 103),
				tableNew(),
			].map(({ id, suggestion }) => ({ id, suggestion }));
			let loads = 0;
			const db = session.liveSuggestions(
				session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
				async () => ({
					currentVersion: 8,
					entries:
						++loads === 1
							? entries
							: [...entries, { id: main.id, suggestion: main.suggestion }],
				}),
				() => true,
				true,
			);
			await db.receive({ currentVersion: 8, updates: [] });
			assert.equal(db.snapshot, undefined);
			assert.equal(db.refreshing, true);
			if (recovery === "quiet") {
				t.mock.timers.tick(29999);
				assert.equal(loads, 1);
				t.mock.timers.tick(1);
				await new Promise((resolve) => setImmediate(resolve));
				assert.equal(loads, 2);
			} else {
				t.mock.timers.tick(31000);
				await db.receive({ currentVersion: 9, updates: [] });
				assert.equal(db.snapshot, undefined);
				await db.receive({ currentVersion: 10, updates: [main] });
				assert.equal(loads, 1);
			}
			assert.ok(db.snapshot);
			assert.equal(db.refreshing, false);
			db.stop();
		},
	);

test("a refresh that stays incomplete reloads once and never publishes", async (t) => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
	const { id, suggestion } = coreMethods()[0];
	let loads = 0;
	const db = session.liveSuggestions(
		session.initialSuggestions({ currentVersion: 1, entries: [] }, []),
		async () => {
			loads++;
			return { currentVersion: 8, entries: [{ id, suggestion }] };
		},
		() => true,
		true,
	);
	await db.receive({ currentVersion: 8, updates: [] });
	for (let window = 0; window < 4; window++) {
		t.mock.timers.tick(30000);
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(loads, 2);
		assert.equal(db.snapshot, undefined);
	}
	assert.equal(db.refreshing, false);
	await db.receive({
		currentVersion: 9,
		updates: [{ type: "Add", id: 200, suggestion: null }],
	});
	await db.receive({ currentVersion: 10, updates: coreMethods() });
	assert.equal(db.snapshot, undefined);
	assert.equal(loads, 2);
	db.stop();
});
