import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { selectedFile } from "../../sdk/src/edits.ts";
import { inputLimit, parseRecords, readCsv } from "../../src/import-table.ts";

export async function projectData(project, saved = []) {
	const dir = join(project, "data");
	const files = new Map();
	const cleanupFailed = new Set();
	const partial = new Map();
	// At capacity keep displaced Redo copies in memory until the edit settles.
	const displaced = new Map();
	function fits(extra) {
		let size = extra;
		for (const n of partial.values()) size += n;
		for (const f of files.values()) size += f.bytes.length;
		return files.size + partial.size < 64 && size <= 4 * inputLimit;
	}
	async function remove(id) {
		try {
			await checkDirectory();
			await unlink(join(dir, id));
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
	}
	async function checkDirectory() {
		if (!(await lstat(dir)).isDirectory())
			throw Error("Project data directory unavailable.");
	}
	async function copy(entry, restoring = false) {
		// Only the fixture owns the project root. Never recreate it after close.
		if (!restoring) {
			try {
				await mkdir(dir);
			} catch (error) {
				if (error.code !== "EEXIST") throw error;
			}
		}
		await checkDirectory();
		const { id, bytes } = entry;
		if (!/^[a-f0-9-]{36}\.csv$/.test(id)) throw Error("Invalid project file.");
		const path = join(dir, id);
		const handle = await open(path, "wx");
		try {
			try {
				await handle.writeFile(bytes);
			} finally {
				await handle.close();
			}
		} catch (error) {
			try {
				await remove(id);
			} catch {
				// Charge the complete upload until cleanup succeeds, without publishing a CSV reference.
				partial.set(id, bytes.length);
			}
			throw error;
		}
		const expression = '(enso_project.data / "' + id + '")';
		files.set(expression, entry);
		return expression;
	}
	for (const entry of saved) await copy(entry);
	return {
		async add(name, bytes, retained) {
			if (
				typeof name !== "string" ||
				name.length > 255 ||
				!/^.+\.csv$/i.test(name) ||
				/[\\/:]/.test(name) ||
				Array.from(name).some((c) => c.charCodeAt(0) < 32)
			)
				throw Error("Choose a CSV filename without a path.");
			if (bytes.length > inputLimit || bytes.includes(0))
				throw Error("Choose a UTF-8 CSV file up to 5 MiB.");
			parseRecords(await readCsv(new File([bytes], name)), "csv");
			if (!fits(bytes.length) && retained) {
				for (const [expression, f] of files) {
					if (
						cleanupFailed.has(f.id) ||
						retained.some((source) => source.includes(f.id))
					)
						continue;
					await remove(f.id);
					files.delete(expression);
					displaced.set(expression, f);
					if (fits(bytes.length)) break;
				}
			}
			if (!fits(bytes.length))
				throw Error(
					"Project CSV storage is full. Remove unused CSV cards, then reopen through File to clear undo history.",
				);
			return copy({ id: randomUUID() + ".csv", name, bytes });
		},
		label(expression) {
			return files.get(expression)?.name;
		},
		snapshot(source) {
			return [...files.values()].filter((f) => source.includes(f.id));
		},
		get needsRestore() {
			return displaced.size > 0;
		},
		async prune(history) {
			let failure;
			for (const id of partial.keys()) {
				try {
					await remove(id);
					partial.delete(id);
				} catch (error) {
					failure ??= error;
				}
			}
			for (const [expression, file] of files) {
				if (history.some((source) => source.includes(file.id))) continue;
				try {
					await remove(file.id);
				} catch (error) {
					cleanupFailed.add(file.id);
					failure ??= error;
					continue;
				}
				cleanupFailed.delete(file.id);
				files.delete(expression);
			}
			for (const [expression, file] of displaced) {
				if (history.some((source) => source.includes(file.id))) {
					if (failure) throw failure;
					if (!fits(file.bytes.length))
						throw Error("Cannot restore CSV history.");
					await copy(file, true);
				}
				displaced.delete(expression);
			}
			if (failure) throw failure;
		},
	};
}

/** Copy a selected file and put its project reference into the edit. */
export async function attachFile({
	command,
	upload,
	descriptor,
	files,
	history,
}) {
	const { index, name, bytes } = upload;
	const failure = (message) => ({ failure: { status: "rejected", message } });
	if (
		!["create", "configure"].includes(command.kind) ||
		!descriptor?.arguments[index]?.file ||
		command.values[index] !== selectedFile
	)
		return failure("Choose a supported file argument.");
	const values = [...command.values];
	try {
		values[index] = await files.add(name, bytes, [...history, ...values]);
	} catch (error) {
		// File system messages can contain local paths.
		return failure(
			error.code ? "Could not copy the CSV into this project." : error.message,
		);
	}
	return { command: { ...command, values } };
}
