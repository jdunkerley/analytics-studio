import assert from "node:assert/strict";
import test from "node:test";
import * as session from "./session.mjs";

test("startup keeps streamed suggestions before an empty reply and reconciles versions", () => {
	const table = {
		type: "method",
		module: "Standard.Table.Table",
		name: "take",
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
