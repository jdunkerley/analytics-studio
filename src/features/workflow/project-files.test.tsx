import type { SessionFiles, StudioSession } from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { bikeFiles, type OpenBike } from "@/bike-files";
import { projectLimit } from "@/import-table";
import { openStructured } from "@/structured-files";
import type { StudioProvider } from "@/studio-providers";
import { button, card, settle, stubDialogs, stubLocks } from "@/test/canvas";
import { openBike } from "@/test/real-sessions";
import { entries, renderStudio } from "@/test/studio";

// jsdom has no layout, which CodeMirror measures.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});
beforeEach(() => {
	stubDialogs();
	stubLocks();
	onTestFinished(() => localStorage.clear());
});

/** Bike with its real files and no DuckDB. */
const startBike: OpenBike = async (
	table = bikeInput(),
	source,
	external = false,
) => {
	const { session } = openBike(source);
	const files = bikeFiles(session, { table, external }, startBike);
	return Object.assign(session, { files });
};
const files = (session: StudioSession) => session.files as SessionFiles;
const graph = (names: readonly string[], graphId = "saved") =>
	JSON.stringify({
		format: "structured-1",
		graphId,
		revision: 7,
		next: names.length + 1,
		items: names.map((name, i) => ({
			id: `n${i + 1}`,
			name,
			operation: "number",
			values: [i],
		})),
	});
const bike = async (name: string) =>
	files(await startBike(undefined, `${name} = 200`)).serialize();
/** What each project calls the same things. The behaviour does not differ. */
const cases = [
	[
		"Bike",
		{
			key: "studio.current",
			copy: "workflow-stored.json",
			entry: () => entries(() => startBike()).bike,
			/** A project with a single number of this name. */
			text: bike,
			invalid: /unavailable adapter|valid JSON|Invalid project/,
			field: /^Value$/,
			refused: "-1",
		},
	],
	[
		"Structured",
		{
			key: "studio.structured",
			copy: "workflow-stored.graph.json",
			entry: () => entries().structured,
			text: async (name: string) => graph([name]),
			invalid: /^Invalid graph file\. Your graph is unchanged\.$/,
			field: /^value$/,
			refused: "-0",
		},
	],
] as const;

const press = (name: string) => act(async () => fireEvent.click(button(name)));
const dialog = () => within(screen.getByRole("dialog"));
/** Choose a file in the open dialog. */
async function pick(...parts: BlobPart[]) {
	const file = new File(parts, "project.json");
	await act(async () => {
		fireEvent.change(dialog().getByLabelText("Workflow file"), {
			target: { files: [file] },
		});
	});
	await settle();
	return file;
}
async function replaceWith(text: string) {
	await press("Open Project");
	await pick(text);
	await press("Open workflow");
	await settle();
}
/** Rename the only card, which is an edit on every project. */
async function rename(from: string, to: string) {
	await press(`Rename ${from}`);
	const name = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(name, { target: { value: to } });
	await act(async () => name.form?.requestSubmit());
	await settle();
}
/** Collect every session that this project opens, also from the browser's storage. */
function watch(provider: StudioProvider, seen: StudioSession[]) {
	const open: StudioProvider["open"] = async (signal) => {
		const session = await provider.open(signal);
		seen.push(session);
		const { prepare, ...rest } = files(session);
		return Object.assign(session, {
			files: {
				...rest,
				prepare(text: string) {
					const project = prepare(text);
					return {
						...project,
						async open(input?: string) {
							const next = await project.open(input);
							seen.push(next);
							return next;
						},
					};
				},
			},
		});
	};
	return { ...provider, open };
}
const warns = () =>
	!window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
/** Text that downloads as a file. */
function downloads() {
	const texts: Promise<string>[] = [];
	const names: string[] = [];
	const create = vi.fn((blob: Blob) => {
		texts.push(blob.text());
		return "blob:file";
	});
	Object.assign(URL, { createObjectURL: create, revokeObjectURL: () => {} });
	const click = vi
		.spyOn(HTMLAnchorElement.prototype, "click")
		.mockImplementation(function (this: HTMLAnchorElement) {
			names.push(this.download);
		});
	onTestFinished(() => click.mockRestore());
	return { texts, names };
}

describe.each(cases)("%s files", (_, project) => {
	const { key, entry, text, invalid, field, refused, copy } = project;
	const stored = () => localStorage.getItem(key);
	async function open(...names: string[]) {
		const [name] = names;
		if (name) localStorage.setItem(key, await text(name));
		const { original } = entries();
		const chosen = entry();
		const { choose } = await renderStudio([original, chosen]);
		await choose(chosen);
		await settle();
		return { choose, original, chosen };
	}
	it("writes nothing until the first edit, and then each one", async () => {
		const saved = await text("limit");
		localStorage.setItem(key, saved);
		const set = vi.spyOn(Storage.prototype, "setItem");
		onTestFinished(() => set.mockRestore());
		await open();
		expect(set).not.toHaveBeenCalled();
		await rename("limit", "renamed");
		expect(stored()).toContain("renamed");
		expect(warns()).toBe(false);
	});
	it("never overwrites what another tab has saved since", async () => {
		await open("limit");
		localStorage.setItem(key, "newer work");
		await rename("limit", "renamed");
		expect(stored()).toBe("newer work");
		expect(screen.getByRole("alert").textContent).toBe(
			"Project changed in another tab. Export your copy before reloading.",
		);
		expect(warns()).toBe(true);
		// Opening a file does not get around it either.
		await replaceWith(await text("other"));
		expect(card("other")).toBeTruthy();
		expect(stored()).toBe("newer work");
	});
	it("replaces the project only once the user confirms", async () => {
		await open("limit");
		await press("Open Project");
		expect(screen.queryByRole("button", { name: "Open workflow" })).toBeNull();
		await pick(await text("other"));
		expect(dialog().getByText(/clears its undo history/)).toBeTruthy();
		expect(card("limit")).toBeTruthy();
		await press("Cancel");
		await settle();
		expect(document.activeElement?.textContent).toBe("File");
		expect(card("limit")).toBeTruthy();
		expect(stored()).toBe(await text("limit"));
		await rename("limit", "renamed");
		await replaceWith(await text("other"));
		expect(card("other")).toBeTruthy();
		expect(screen.queryByRole("article", { name: "renamed" })).toBeNull();
		expect(stored()).toBe(await text("other"));
		expect(button("Undo").disabled).toBe(true);
		// The dialog has gone with the control that was used.
		expect(document.activeElement?.textContent).toBe("File");
	});
	it("explains a file that it cannot read, and changes nothing", async () => {
		await open("limit");
		await press("Open Project");
		await pick("{}");
		expect(dialog().getByRole("alert").textContent).toMatch(invalid);
		expect(screen.queryByRole("button", { name: "Open workflow" })).toBeNull();
		await pick(await text("other"));
		expect(dialog().queryByRole("alert")).toBeNull();
		expect(button("Open workflow").disabled).toBe(false);
		await press("Cancel");
		expect(card("limit")).toBeTruthy();
	});
	it("keeps everything as it was if the user cancels while a file loads", async () => {
		await open("limit");
		await press("Open Project");
		const contents = new TextEncoder().encode(await text("other"));
		let loaded = () => {};
		const file = new File([], "slow.json");
		file.arrayBuffer = () =>
			new Promise((resolve) => {
				loaded = () => resolve(contents.buffer);
			});
		const picker = dialog().getByLabelText<HTMLInputElement>("Workflow file");
		await act(async () => {
			fireEvent.change(picker, { target: { files: [file] } });
		});
		expect(dialog().getByRole("status").textContent).toBe("Opening…");
		expect(picker.closest("fieldset")?.disabled).toBe(true);
		await press("Cancel");
		await press("Open Project");
		expect(dialog().queryByRole("status")).toBeNull();
		// The file arrives in a dialog that did not ask for it.
		await act(async () => loaded());
		await settle();
		expect(screen.queryByRole("button", { name: "Open workflow" })).toBeNull();
		expect(card("limit")).toBeTruthy();
	});
	it("refuses a file that is too large without reading it", async () => {
		await open("limit");
		await press("Open Project");
		const file = new File(["{}"], "large.json");
		const read = vi.fn();
		Object.defineProperties(file, {
			size: { value: projectLimit + 1 },
			arrayBuffer: { value: read },
			text: { value: read },
		});
		await act(async () => {
			fireEvent.change(dialog().getByLabelText("Workflow file"), {
				target: { files: [file] },
			});
		});
		expect(dialog().getByRole("alert").textContent).toBe(
			"Project file too large. Your project is unchanged.",
		);
		expect(read).not.toHaveBeenCalled();
	});
	it("words the refusal of a file that is not text, or that cannot be read", async () => {
		await open("limit");
		await press("Open Project");
		const refusal =
			"Could not read this file. Choose a JSON file in UTF-8. Your project is unchanged.";
		await pick(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]));
		expect(dialog().getByRole("alert").textContent).toBe(refusal);
		await pick(await text("other"));
		expect(dialog().queryByRole("alert")).toBeNull();
		const file = new File(["{}"], "gone.json");
		file.arrayBuffer = () =>
			Promise.reject(new DOMException("Not readable.", "NotReadableError"));
		await act(async () => {
			fireEvent.change(dialog().getByLabelText("Workflow file"), {
				target: { files: [file] },
			});
		});
		expect(dialog().getByRole("alert").textContent).toBe(refusal);
		expect(screen.queryByRole("button", { name: "Open workflow" })).toBeNull();
	});
	it.each(["takes", "leaves"])(
		"%s the focus once a file has been read, depending on who has it",
		async (which) => {
			await open("limit");
			await press("Open Project");
			const elsewhere = document.body.appendChild(
				document.createElement("button"),
			);
			onTestFinished(() => elsewhere.remove());
			const picker = dialog().getByLabelText<HTMLInputElement>("Workflow file");
			picker.focus();
			const contents = new TextEncoder().encode(await text("other"));
			let loaded = () => {};
			const file = new File([], "slow.json");
			file.arrayBuffer = () =>
				new Promise((resolve) => {
					loaded = () => resolve(contents.buffer);
				});
			await act(async () => {
				fireEvent.change(picker, { target: { files: [file] } });
			});
			if (which === "leaves") elsewhere.focus();
			// The picker is disabled meanwhile. A browser then takes its focus away at the next
			// frame, and so does jsdom.
			await settle();
			expect(document.activeElement).toBe(
				which === "takes" ? document.body : elsewhere,
			);
			await act(async () => loaded());
			await settle();
			expect(button("Open workflow").disabled).toBe(false);
			expect(document.activeElement).toBe(
				which === "takes" ? button("Cancel") : elsewhere,
			);
		},
	);
	it("does not open a file over a card edit that is not finished", async () => {
		await open("limit");
		const value = () =>
			within(card("limit")).getByLabelText<HTMLInputElement>(field, {
				selector: "input",
			});
		fireEvent.change(value(), { target: { value: refused } });
		fireEvent.keyDown(value(), { key: "Enter" });
		fireEvent.blur(value());
		await settle();
		await press("Open Project");
		expect(screen.getByRole("dialog").textContent).toContain(
			"Finish or discard the unsaved card edit first.",
		);
		expect(screen.queryByLabelText("Workflow file")).toBeNull();
		await press("Cancel");
		// What is confirmed can still be exported.
		await press("Export project");
		expect(button("Download project").disabled).toBe(false);
		await press("Cancel");
		expect(value().value).toBe(refused);
		fireEvent.keyDown(value(), { key: "Escape" });
		await settle();
		await press("Open Project");
		expect(dialog().getByLabelText("Workflow file")).toBeTruthy();
	});
	it("says so while a refused name is open, also for an export", async () => {
		await open("limit");
		await rename("limit", " ");
		for (const entry of ["Open Project", "Export project"]) {
			await press(entry);
			expect(screen.getByRole("dialog").textContent).toContain(
				"Press Enter or Escape in the open field first.",
			);
			await press("Cancel");
			await settle();
		}
		fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" });
		// A field that nobody has typed in closes when the dialog takes the focus.
		await press("Rename limit");
		await press("Open Project");
		expect(dialog().getByLabelText("Workflow file")).toBeTruthy();
		expect(screen.queryByLabelText("Name")).toBeNull();
	});
	it.each(["Open Project", "Export project"])(
		"says that a change has finished when %s goes on",
		async (action) => {
			localStorage.setItem(key, await text("limit"));
			const seen: StudioSession[] = [];
			await renderStudio([watch(entry(), seen)]);
			await settle();
			const session = seen.at(-1);
			if (!session) throw Error("Expected a session.");
			// No edit takes time on Structured, so this holds one back on every project.
			const { commit } = session;
			let finish = () => {};
			vi.spyOn(session, "commit").mockImplementationOnce(async (edit) => {
				await new Promise<void>((resolve) => {
					finish = resolve;
				});
				return commit(edit);
			});
			await press(action);
			expect(dialog().queryByRole("status")).toBeNull();
			act(() => card("limit").focus());
			fireEvent.keyDown(card("limit"), { key: "Delete" });
			await settle();
			const status = dialog().getByRole("status");
			expect(status.textContent).toBe(
				"A change is still running. Wait for it to finish.",
			);
			await act(async () => finish());
			await settle();
			expect(screen.queryByRole("article", { name: "limit" })).toBeNull();
			// A screen reader hears a region change only if it was there before.
			expect(dialog().getByRole("status")).toBe(status);
			expect(status.textContent).toBe(
				"The change has finished. You can go on.",
			);
			await press("Cancel");
			await press(action);
			expect(dialog().queryByRole("status")).toBeNull();
		},
	);
	it("exports the confirmed project under its own name", async () => {
		const { texts, names } = downloads();
		const { chosen } = await open("limit");
		await press("Export project");
		await press("Download project");
		expect(await Promise.all(texts)).toEqual([await text("limit")]);
		const session = await chosen.open(new AbortController().signal);
		expect(names).toEqual([session.files?.fileName]);
		expect(document.activeElement?.textContent).toBe("File");
	});
	it("has no file entries while another project covers it", async () => {
		const { choose, original, chosen } = await open("limit");
		await choose(original);
		expect(screen.queryByRole("button", { name: "Open Project" })).toBeNull();
		await choose(chosen);
		expect(button("Open Project").disabled).toBe(false);
	});

	/** Make the browser refuse to read its storage until the returned function is called. */
	function blockStorage() {
		const get = vi.spyOn(Storage.prototype, "getItem");
		get.mockImplementation(() => {
			throw Error("offline");
		});
		onTestFinished(() => get.mockRestore());
		return () => get.mockRestore();
	}
	const offline =
		"Local storage is unavailable. Export your work before reloading. Once storage returns, your next edit is saved if the browser holds no other project.";
	it("says at once that storage cannot be read, and saves when that has passed", async () => {
		const name = key === "studio.current" ? "minimum" : "number";
		const restore = blockStorage();
		await open();
		expect(screen.getByRole("alert").textContent).toBe(offline);
		expect(warns()).toBe(false);
		if (name === "number") {
			await press("Add source");
			await settle();
			await press("Number");
			await settle();
		}
		await rename(name, "first");
		expect(warns()).toBe(true);
		restore();
		await rename("first", "second");
		expect(stored()).toContain("second");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(warns()).toBe(false);
	});
	it("keeps a saved project that it could not read until the user agrees to replace it", async () => {
		const saved = await text("saved");
		localStorage.setItem(key, saved);
		const restore = blockStorage();
		await open();
		restore();
		const name = key === "studio.current" ? "minimum" : "number";
		if (name === "number") {
			await press("Add source");
			await settle();
			await press("Number");
			await settle();
		}
		await rename(name, "mine");
		expect(stored()).toBe(saved);
		expect(screen.getByRole("alert").textContent).toBe(
			"This browser already holds a saved project. Reload to open it. To keep your changes instead, export them and open that file, which replaces the saved project.",
		);
		// The saved project can be kept from every dialog, also before it is replaced.
		const { texts, names } = downloads();
		for (const entry of ["Open Project", "Export project"]) {
			await press(entry);
			const { textContent } = screen.getByRole("dialog");
			expect(textContent).toContain(
				"This browser already holds a saved project. Reload to open it.",
			);
			expect(textContent).toContain("Download it as stored.");
			// An export replaces nothing by itself.
			const exports = entry === "Export project";
			expect(textContent?.includes("overwrites it")).toBe(!exports);
			expect(
				textContent?.includes(
					"An export does not change it. To replace it, open the exported file.",
				),
			).toBe(exports);
			await press("Download stored workflow");
		}
		expect(await Promise.all(texts)).toEqual([saved, saved]);
		// The advice is to export and then open that file, so it cannot have the same name.
		await press("Export project");
		await press("Download project");
		expect(names).toEqual([copy, copy, copy.replace("-stored", "")]);
		await press("Open Project");
		await pick(await text("other"));
		expect(
			dialog().getByText(/Replacing the project here overwrites it/),
		).toBeTruthy();
		await press("Cancel");
		await settle();
		// To look at the question is not to agree.
		await rename("mine", "still mine".replace(" ", "_"));
		expect(stored()).toBe(saved);
		// Another tab writes while the question is open.
		await press("Open Project");
		await pick(await text("other"));
		localStorage.setItem(key, "newer");
		await press("Open workflow");
		await settle();
		expect(card("other")).toBeTruthy();
		expect(stored()).toBe("newer");
		expect(screen.getByRole("alert").textContent).toContain(
			"Project changed in another tab.",
		);
		// The next question is about the newer text.
		await replaceWith(await text("last"));
		expect(stored()).toBe(await text("last"));
		expect(screen.queryByRole("alert")).toBeNull();
	});
	it.each(["{", ""])(
		"keeps text that it cannot read (%j) until a file replaces it",
		async (saved) => {
			localStorage.setItem(key, saved);
			await open();
			await press("Open Project");
			// The rows of this text cannot be known, so nothing is said about them.
			expect(screen.getByRole("dialog").textContent).toContain(
				"Download it as stored.",
			);
			await press("Cancel");
			await settle();
			expect(stored()).toBe(saved);
			expect(
				screen.getByText(/Could not restore the local project/),
			).toBeTruthy();
			await replaceWith(await text("other"));
			expect(stored()).toBe(await text("other"));
			expect(
				screen.queryByText(/Could not restore the local project/),
			).toBeNull();
			await rename("other", "renamed");
			expect(stored()).toContain("renamed");
		},
	);
});

const graphKey = "studio.structured";
async function openEmpty(saved: string) {
	localStorage.setItem(graphKey, saved);
	const { structured } = entries();
	await renderStudio([structured]);
}
it("lets only the project that replaces a saved one use the user's consent", async () => {
	const key = "studio.current";
	const saved = await bike("saved");
	localStorage.setItem(key, saved);
	const get = vi.spyOn(Storage.prototype, "getItem");
	get.mockImplementation(() => {
		throw Error("offline");
	});
	onTestFinished(() => get.mockRestore());
	const sessions: StudioSession[] = [];
	const { original, bike: chosen } = entries(async () => {
		const session = await startBike();
		sessions.push(session);
		return session;
	});
	const { choose } = await renderStudio([original, chosen]);
	await choose(chosen);
	await settle();
	get.mockRestore();
	// Another tab holds the lock, so a save has to wait for it.
	const waiting: (() => void)[] = [];
	const release = () => {
		for (const run of waiting.splice(0)) run();
	};
	Object.defineProperty(navigator, "locks", {
		value: {
			request: (_: string, run: () => void) =>
				new Promise<void>((done) => {
					waiting.push(() => {
						run();
						done();
					});
				}),
		},
		configurable: true,
	});
	await rename("minimum", "mine");
	expect(waiting).toHaveLength(1);
	// The host closes the project on show once the user has agreed, and before its bar has
	// gone. The lock comes free at that moment.
	const [outgoing] = sessions;
	if (!outgoing) throw Error("Expected the project on show.");
	const close = outgoing.close.bind(outgoing);
	let between: string | null = null;
	outgoing.close = () => {
		release();
		between = localStorage.getItem(key);
		close();
	};
	const other = await bike("other");
	await press("Open Project");
	await pick(other);
	await press("Open workflow");
	await settle();
	release();
	await settle();
	expect(between).toBe(saved);
	expect(card("other")).toBeTruthy();
	expect(localStorage.getItem(key)).toBe(other);
	expect(screen.queryByRole("alert")).toBeNull();
});
it("lets the user work in the empty project that opens in place of an unreadable one, and saves nothing", async () => {
	const { texts } = downloads();
	await openEmpty("broken");
	expect(screen.getByRole("alert").textContent).toBe(
		"Could not restore the local project. Changes are not saved. Open another project to resume saving.",
	);
	expect(warns()).toBe(false);
	await press("Add source");
	await settle();
	await press("Number");
	await settle();
	expect(card("number")).toBeTruthy();
	expect(localStorage.getItem(graphKey)).toBe("broken");
	expect(warns()).toBe(true);
	// Both the work on show and the text that cannot be read can be kept.
	await press("Export project");
	await press("Download project");
	await press("Export project");
	await press("Download stored workflow");
	const [mine, before] = await Promise.all(texts);
	expect(mine).toContain('"number"');
	expect(before).toBe("broken");
	await replaceWith(mine ?? "");
	expect(card("number")).toBeTruthy();
	expect(localStorage.getItem(graphKey)).toBe(mine);
	expect(warns()).toBe(false);
});
it("speaks of code and rows in an export only if a project has rows to include", async () => {
	const { structured, bike } = entries(() => startBike());
	const { choose } = await renderStudio([structured, bike]);
	await press("Export project");
	expect(screen.getByRole("dialog").textContent).not.toMatch(/code|rows/);
	expect(screen.queryByRole("checkbox")).toBeNull();
	await press("Cancel");
	await choose(bike);
	await press("Export project");
	expect(screen.getByRole("dialog").textContent).toMatch(/External rows/);
	expect(screen.getByRole("checkbox")).toBeTruthy();
});
it("takes what it says about rows and tables from the project", async () => {
	const { bike } = entries(async () => {
		const session = await startBike();
		return Object.assign(session, {
			files: {
				...files(session),
				dataNote: "Rows stay behind.",
				pasteExample: "City\tPeople",
			},
		});
	});
	await renderStudio([bike]);
	await press("Export project");
	const { textContent } = screen.getByRole("dialog");
	expect(textContent).toContain("Rows stay behind.");
	expect(textContent).not.toMatch(/External rows|literals and comments/);
	await press("Cancel");
	await press("New Project");
	await press("Paste table");
	expect(
		screen.getByLabelText<HTMLTextAreaElement>("Table data").placeholder,
	).toBe("City\tPeople");
});
it("offers a new project only where the files can make one", async () => {
	const { structured, bike } = entries(() => startBike());
	const { choose } = await renderStudio([structured, bike]);
	expect((await openStructured()).files?.create).toBeUndefined();
	expect(screen.queryByRole("button", { name: "New Project" })).toBeNull();
	await choose(bike);
	expect(button("New Project")).toBeTruthy();
});
it("speaks of reconnecting data only for a stored project that lacks its data", async () => {
	const external = files(
		await startBike(undefined, 'stations = input("Stations")', true),
	);
	localStorage.setItem("studio.current", external.serialize());
	const { bike } = entries(() => startBike());
	await renderStudio([bike]);
	expect(screen.getByRole("dialog").textContent).toContain(
		"Download it as stored, without reconnecting data.",
	);
});
