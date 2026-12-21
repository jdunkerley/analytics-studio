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
	const entry = (id) => ({ id, suggestion: { name: String(id) } });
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
test("one engine notification can advance several versions", async () => {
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
			suggestion: { name: String(id) },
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
	const pending = db.receive({ currentVersion: 3, updates: [] });
	await db.receive(batch);
	gate.resolve(fresh);
	await pending;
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
		updates: [{ id: 2, type: "Add", suggestion: { name: "new" } }],
	});
	assert.deepEqual(db.snapshot?.entries, [
		{ id: 2, suggestion: { name: "new" } },
	]);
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
			updates: [{ type: "Add", id, suggestion: { name: "new" } }],
		});
	assert.equal(loads, 1);
	assert.deepEqual(
		db.snapshot.entries.map((e) => e.id),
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
