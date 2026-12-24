import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as data from "./project-data.mjs";

async function directory(t) {
	const root = await mkdtemp(join(tmpdir(), "studio-csv-test-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return root;
}
const name = 'my "orders".csv';
const bytes = Buffer.from("\ufeffSKU,Units\r\nCafé,12\r\n");
test("project CSV copies use generated names and restore exact bytes after replacement and undo", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const first = await files.add(name, bytes);
	const next = await files.add(name, Buffer.from("SKU,Units\nx,2"));
	assert.notEqual(first, next);
	assert.match(first, /^\(enso_project\.data \/ "[a-f0-9-]+\.csv"\)$/);
	assert.equal(files.label(first), name);
	const old = files.snapshot(first);
	assert.equal(old.length, 1);
	await files.prune([next, first]);
	assert.equal((await readdir(join(root, "data"))).length, 2);
	await files.prune([next]);
	assert.equal((await readdir(join(root, "data"))).length, 1);
	const reopened = await directory(t);
	const restored = await data.projectData(reopened, old);
	assert.equal(restored.label(first), name);
	assert.equal(restored.label(next), undefined);
	const [path] = await readdir(join(reopened, "data"));
	assert.deepEqual(await readFile(join(reopened, "data", path)), bytes);
});
test("invalid selections leave no copies or references", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	for (const [label, content] of [
		["../test.csv", bytes],
		["C:\\evil.csv", bytes],
		["test.xls", bytes],
		[name, Buffer.from([255])],
		[name, Buffer.from("a,b\n1")],
		[name, Buffer.alloc(0)],
		[name, Buffer.from("a\n\0")],
		[name, Buffer.alloc(5 * 1024 * 1024 + 1)],
	]) {
		await assert.rejects(files.add(label, content));
	}
	assert.deepEqual(await readdir(root), []);
});

test("CSV structure checks leave cell interpretation to Enso", async (t) => {
	const files = await data.projectData(await directory(t));
	for (const column of ["Trips", "Count"])
		await files.add(name, Buffer.from(column + ",Station\n1e-400,North\n"));
});
test("a full history permits branching and restores redo after failure", async (t) => {
	const files = await data.projectData(await directory(t));
	const past = [];
	for (let i = 0; i < 64; i++) past.push(await files.add(name, bytes));
	await assert.rejects(files.add(name, bytes, past), /full/);
	const redo = past.pop();
	const failed = await files.add(name, bytes, past);
	await files.prune([...past, redo]);
	assert.equal(files.label(redo), name);
	assert.equal(files.label(failed), undefined);
	const next = await files.add(name, bytes, past);
	await files.prune([...past, next]);
	assert.equal(files.label(redo), undefined);
	assert.equal(files.label(next), name);
});
test("a missing copy cannot prevent cleanup of later copies", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const first = await files.add(name, bytes);
	const second = await files.add(name, bytes);
	await rm(join(root, "data", files.snapshot(first)[0].id));
	await files.prune([]);
	assert.deepEqual(await readdir(join(root, "data")), []);
	assert.equal(files.label(first), undefined);
	assert.equal(files.label(second), undefined);
});

test("failed cleanup still consumes quota until deletion succeeds", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const blocked = await files.add(name, bytes);
	const path = join(root, "data", files.snapshot(blocked)[0].id);
	await rm(path);
	const { mkdir, rmdir } = await import("node:fs/promises");
	await mkdir(path);
	const later = await files.add(name, bytes);
	await assert.rejects(files.prune([]));
	assert.equal(files.label(later), undefined);
	const retained = [];
	for (let i = 0; i < 63; i++)
		retained.push(await files.add(name, bytes, retained));
	await assert.rejects(files.add(name, bytes, retained), /full/);
	await rmdir(path);
	await files.prune(retained);
	await files.add(name, bytes, retained);
});

test("a partial write with failed cleanup counts until pruning succeeds", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const retained = [];
	for (let i = 0; i < 63; i++)
		retained.push(await files.add(name, bytes, retained));
	const { default: io } = await import("node:fs/promises");
	const { syncBuiltinESMExports } = await import("node:module");
	const open = io.open;
	t.mock.method(io, "open", async (...args) => {
		const handle = await open(...args);
		await handle.writeFile(bytes.subarray(0, 2));
		handle.writeFile = async () => {
			throw Error("disk full");
		};
		return handle;
	});
	t.mock.method(io, "unlink", async () => {
		throw Error("file locked");
	});
	syncBuiltinESMExports();
	try {
		await assert.rejects(files.add(name, bytes, retained), /disk full/);
	} finally {
		t.mock.restoreAll();
		syncBuiltinESMExports();
	}
	assert.equal((await readdir(join(root, "data"))).length, 64);
	await assert.rejects(files.add(name, bytes, retained), /full/);
	await files.prune(retained);
	assert.equal((await readdir(join(root, "data"))).length, 63);
	await files.add(name, bytes, retained);
});

test("branching at capacity rejects a locked redo file before creating a copy", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const past = [];
	for (let i = 0; i < 63; i++) past.push(await files.add(name, bytes));
	const redo = await files.add(name, bytes);
	const dir = join(root, "data");
	const path = join(dir, files.snapshot(redo)[0].id);
	const { default: io } = await import("node:fs/promises");
	const { syncBuiltinESMExports } = await import("node:module");
	t.mock.method(io, "unlink", async () => {
		throw Error("file locked");
	});
	syncBuiltinESMExports();
	try {
		await assert.rejects(files.add(name, bytes, past), /locked|full/);
	} finally {
		t.mock.restoreAll();
		syncBuiltinESMExports();
	}
	assert.equal((await readdir(dir)).length, 64);
	assert.deepEqual(await readFile(path), bytes);
	await files.add(name, bytes, past);
	assert.equal((await readdir(dir)).length, 64);
	await files.prune([...past, redo]);
	assert.deepEqual(await readFile(path), bytes);
	assert.equal((await readdir(dir)).length, 64);
});
test("pruning a closed project never recreates its directory", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	await files.add(name, bytes);
	await rm(root, { recursive: true });
	await files.prune([]);
	await assert.rejects(readdir(root), { code: "ENOENT" });
});

test("the byte limit holds while a failed branch blocks Redo restoration", async (t) => {
	const root = await directory(t);
	const { randomUUID } = await import("node:crypto");
	const saved = Array.from({ length: 4 }, () => ({
		id: randomUUID() + ".csv",
		name,
		bytes: Buffer.alloc(5 * 1024 * 1024, 65),
	}));
	const files = await data.projectData(root, saved);
	const history = saved.map((f) => f.id);
	const trial = await files.add(name, bytes, history.slice(0, 3));
	const dir = join(root, "data");
	const path = join(dir, files.snapshot(trial)[0].id);
	const { mkdir, rmdir } = await import("node:fs/promises");
	await rm(path);
	await mkdir(path);
	await assert.rejects(files.prune(history));
	assert.equal(files.needsRestore, true);
	assert.equal((await readdir(dir)).length, 4);
	await rmdir(path);
	await files.prune(history);
	assert.equal(files.needsRestore, false);
	assert.equal((await readdir(dir)).length, 4);
	assert.deepEqual(await readFile(join(dir, saved[3].id)), saved[3].bytes);
});

test("an upload paused in validation cannot recreate a closed project", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const paused = Promise.withResolvers();
	const resume = Promise.withResolvers();
	const read = File.prototype.arrayBuffer;
	t.mock.method(File.prototype, "arrayBuffer", async function () {
		paused.resolve();
		await resume.promise;
		return read.call(this);
	});
	const pending = files.add(name, bytes);
	await paused.promise;
	await rm(root, { recursive: true });
	resume.resolve();
	await assert.rejects(pending, { code: "ENOENT" });
	await assert.rejects(readdir(root), { code: "ENOENT" });
});

test("a selected file only fills the supported argument that asked for it", async () => {
	const { attachFile } = await import("./project-data.mjs");
	const added = [];
	const files = {
		async add(name, bytes, retained) {
			added.push({ name, bytes, retained });
			if (name === "bad.csv") throw Error("Row 2 has 1 value.");
			if (name === "disk.csv")
				throw Object.assign(Error("ENOSPC: C:/private"), { code: "ENOSPC" });
			return "(enso_project.data / 'copy.csv')";
		},
	};
	const descriptor = {
		arguments: [
			{ label: "path", file: { accept: ".csv" } },
			{ label: "format" },
		],
	};
	const command = { kind: "create", name: "a", values: ["Selected CSV", "x"] };
	const upload = { index: 0, name: "a.csv", bytes: Buffer.from("A\n1") };
	const attach = (changes = {}) =>
		attachFile({
			command,
			upload,
			descriptor,
			files,
			history: ["old"],
			...changes,
		});
	assert.deepEqual(await attach(), {
		command: { ...command, values: ["(enso_project.data / 'copy.csv')", "x"] },
	});
	assert.deepEqual(added[0].retained, ["old", "Selected CSV", "x"]);
	assert.deepEqual(command.values, ["Selected CSV", "x"]);
	for (const changes of [
		{ upload: { ...upload, index: 1 } },
		{ upload: { ...upload, index: 5 } },
		{ command: { ...command, values: ["other", "x"] } },
		{ command: { kind: "setSource", source: "main = 1" } },
		{ descriptor: undefined },
	])
		assert.equal(
			(await attach(changes)).failure.message,
			"Choose a supported file argument.",
		);
	assert.equal(added.length, 1);
	const named = (name) => attach({ upload: { ...upload, name } });
	assert.equal((await named("bad.csv")).failure.message, "Row 2 has 1 value.");
	assert.equal(
		(await named("disk.csv")).failure.message,
		"Could not copy the CSV into this project.",
	);
});

test("code that works out a file's path keeps every copy", async (t) => {
	const files = await data.projectData(await directory(t));
	const used = await files.add(name, bytes);
	const other = await files.add(name, bytes);
	// Both have been part of a successful edit.
	await files.prune([used, other]);
	const count = (source) => files.snapshot(source).length;
	assert.equal(count("orders = Data.read " + used), 1);
	assert.equal(count("both = [" + used + ", " + other + "]"), 2);
	for (const source of [
		"orders = Data.read (enso_project.data / file_name)",
		"all = enso_project.data.list",
		"one = Data.read " + used + "\nall = Data.list enso_project.root",
	]) {
		assert.equal(count(source), 2, source);
		await files.prune([source]);
		assert.equal(files.label(other), name, source);
	}
	// Room is never made by removing a copy that such code may read.
	const more = [];
	for (let i = 0; i < 62; i++) more.push(await files.add(name, bytes));
	await files.prune([used, other, ...more]);
	await assert.rejects(
		files.add(name, bytes, ["all = enso_project.data.list"]),
		/full/,
	);
	await files.prune([used]);
	assert.equal(files.label(other), undefined);
	assert.equal(files.label(used), name);
});

test("a failed upload is removed even when code reads files by path", async (t) => {
	const root = await directory(t);
	const files = await data.projectData(root);
	const kept = await files.add(name, bytes);
	const source = "all = enso_project.data.list";
	await files.prune([kept]);
	for (let i = 0; i < 70; i++) {
		const failed = await files.add(name, bytes, [source]);
		await files.prune([source]);
		assert.equal(files.label(failed), undefined);
	}
	assert.equal(files.label(kept), name);
	assert.equal(files.snapshot(source).length, 1);
	// A reopened project has only confirmed copies.
	const reopened = await data.projectData(
		await directory(t),
		files.snapshot(source),
	);
	await reopened.prune([source]);
	assert.equal(reopened.label(kept), name);
});
test("a failed upload at capacity restores a redo copy beside code that reads by path", async (t) => {
	const files = await data.projectData(await directory(t));
	const past = [];
	for (let i = 0; i < 64; i++) past.push(await files.add(name, bytes));
	await files.prune(past);
	const redo = past.pop();
	const future = [redo, "all = enso_project.data.list"];
	const failed = await files.add(name, bytes, past);
	assert.equal(files.needsRestore, true);
	await files.prune([...past, ...future]);
	assert.equal(files.needsRestore, false);
	assert.equal(files.label(redo), name);
	assert.equal(files.label(failed), undefined);
});
