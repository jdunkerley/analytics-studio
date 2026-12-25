import { readFile, writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { editAction, openCode, openExample } from "./menus";

const data = "Station\tTrips\nNorth\t1\nEast\t\nWest\t1\nSouth\t4";
const csv =
	'Station,Trips\r\n"North, East",1\r\n"A ""B""",\r\n"West\r\nEnd",1\r\nSouth,4\r\n';
async function chooseCsv(p: Page, contents = csv) {
	await p.getByLabel("CSV file", { exact: true }).setInputFiles({
		name: "stations.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(contents),
	});
}
const button = (p: Page, name: string) =>
	p.getByRole("button", { name, exact: true });
const total = (p: Page) =>
	p.getByRole("article", { name: "total" }).locator(".step-result");
async function waitForImport(p: Page) {
	await expect(p.getByRole("dialog")).toBeHidden({ timeout: 15000 });
}
async function start(p: Page) {
	await p.goto("/");
	await openExample(p, "filter");
	await expect(total(p)).toHaveText("596", { timeout: 15000 });
}
async function menu(p: Page, name: string) {
	await p.getByLabel("File", { exact: true }).click();
	await button(p, name).click();
}
async function preview(p: Page, text: string) {
	await p.getByText("Paste table", { exact: true }).click();
	await p.getByLabel("Table data").fill(text);
	await button(p, "Preview table").click();
}
async function save(p: Page, include: boolean) {
	await menu(p, "Export project");
	if (include) await p.getByRole("checkbox").check();
	const pending = p.waitForEvent("download");
	await button(p, "Download project").click();
	return readFile(await (await pending).path(), "utf8");
}
test("CSV matches paste, stays local and reopens with or without data", async ({
	page: p,
	browser,
}) => {
	test.setTimeout(60000);
	await p.setViewportSize({ width: 1280, height: 960 });
	await start(p);
	await menu(p, "New Project");
	await button(p, "Import CSV").click();
	await p.evaluate(() => {
		const read = File.prototype.arrayBuffer;
		File.prototype.arrayBuffer = function () {
			const root = document.documentElement;
			root.dataset.reads = String(Number(root.dataset.reads ?? 0) + 1);
			return read.call(this);
		};
	});
	await chooseCsv(p);
	const table = p.getByRole("table", { name: "Import preview" });
	await expect(table).toContainText("North, East");
	await expect(table).toContainText('A "B"');
	await expect(table).toContainText("Missing");
	await button(p, "Use table").focus();
	await p.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect(p.locator("html")).toHaveAttribute("data-reads", "1");
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/csv15.png" });
	await button(p, "Use table").click();
	// The previous graph remains visible until the new database worker opens.
	await waitForImport(p);
	await expect(total(p)).toHaveText("6");
	await button(p, "Profile for stations").click();
	await expect(
		p.getByRole("row", { name: /Trips/ }).getByRole("cell"),
	).toHaveText(["1", "2", "1", "4", "2"]);
	await expect(p.locator("html")).toHaveAttribute("data-reads", "1");
	const plain = await save(p, false);
	const embedded = await save(p, true);
	expect(JSON.parse(embedded).csv).toBe(csv);
	expect(embedded).not.toContain("stations.csv");
	expect(plain).not.toContain("North");
	expect(
		await p.evaluate(() => localStorage.getItem("studio.current")),
	).not.toContain("North");
	for (const text of [plain, embedded]) {
		const fresh = await browser.newPage({
			viewport: { width: 1280, height: 1080 },
		});
		try {
			await start(fresh);
			await menu(fresh, "Open Project");
			await fresh.getByLabel("Workflow file").setInputFiles({
				name: "project.json",
				mimeType: "application/json",
				buffer: Buffer.from(text),
			});
			if (text === plain) {
				await button(fresh, "Import CSV").click();
				await chooseCsv(fresh);
				await expect(button(fresh, "Use table")).toBeVisible();
				if (process.env.CAPTURE_WORKFLOW)
					await fresh.screenshot({ path: ".playwright/reconnect15.png" });
				await button(fresh, "Use table").click();
			} else await button(fresh, "Open workflow").click();
			await waitForImport(fresh);
			await expect(total(fresh)).toHaveText("6");
			await expect(
				fresh.getByRole("article", { name: "stations" }),
			).toContainText("North, East");
		} finally {
			await fresh.close();
		}
	}
});
test("replacing a CSV clears stale previews and cancel preserves the document", async ({
	page: p,
}, info) => {
	await start(p);
	await menu(p, "New Project");
	await button(p, "Import CSV").click();
	await chooseCsv(p);
	await expect(button(p, "Use table")).toBeVisible();
	const picker = p.getByLabel("CSV file", { exact: true });
	const file = info.outputPath("retry.csv");
	await writeFile(file, "Station,Trips\nBad");
	await picker.setInputFiles(file);
	await expect(p.getByRole("alert")).toContainText("Row 2");
	await expect(button(p, "Use table")).toHaveCount(0);
	await expect(picker).toHaveValue("");
	await writeFile(file, "Station,Trips\nSouth,4");
	await picker.setInputFiles(file);
	await expect(p.getByText("1 row · 2 columns")).toBeVisible();
	await expect(button(p, "Use table")).toBeVisible();
	await picker.dispatchEvent("cancel", { bubbles: true });
	await expect(button(p, "Use table")).toBeVisible();
	await button(p, "Cancel").click();
	await expect(total(p)).toHaveText("596");
});
test("paste, profile, filter, reopen and reconnect", async ({
	page: p,
	browser,
}) => {
	test.setTimeout(60000);
	await p.setViewportSize({ width: 1280, height: 960 });
	await start(p);
	await menu(p, "New Project");
	await preview(p, data);
	await expect(p.getByRole("table", { name: "Import preview" })).toContainText(
		"Number",
	);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/paste14.png" });
	await button(p, "Use table").click();
	await waitForImport(p);
	await expect(total(p)).toHaveText("6");
	await button(p, "Profile for stations").click();
	await expect(
		p.getByRole("row", { name: /Trips/ }).getByRole("cell"),
	).toHaveText(["1", "2", "1", "4", "2"]);
	await button(p, "Actions for total").click();
	await button(p, "Insert before total").click();
	await button(p, "Insert filter").click();
	const threshold = p
		.getByRole("article", { name: "busy" })
		.getByRole("spinbutton");
	await expect(threshold).toHaveValue("200");
	await threshold.fill("2");
	await threshold.press("Enter");
	await expect(total(p)).toHaveText("4");
	await expect(p.getByRole("article", { name: "busy" })).toContainText(
		"1 of 1 row",
	);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/result14.png" });
	await button(p, "Add step from stations").click();
	await button(p, "Connect stations to an input…").click();
	await button(p, "Connect · total.table: busy → stations").click();
	await expect(total(p)).toHaveText("6");
	await editAction(p, "Undo");
	await expect(total(p)).toHaveText("4");
	await editAction(p, "Redo");
	await expect(total(p)).toHaveText("6");
	const plain = await save(p, false);
	expect(plain).not.toContain("North");
	expect(
		await p.evaluate(() => localStorage.getItem("studio.current")),
	).not.toContain("North");
	const embedded = await save(p, true);
	for (const text of [embedded, plain]) {
		const fresh = await browser.newPage();
		try {
			await start(fresh);
			await menu(fresh, "Open Project");
			await fresh.getByLabel("Workflow file").setInputFiles({
				name: "project.json",
				mimeType: "application/json",
				buffer: Buffer.from(text),
			});
			if (text === plain) {
				await preview(fresh, data);
				await button(fresh, "Use table").click();
			} else await button(fresh, "Open workflow").click();
			await waitForImport(fresh);
			await expect(total(fresh)).toHaveText("6");
			await button(fresh, "Add step from busy").click();
			await button(fresh, "Connect busy to an input…").click();
			await button(fresh, "Connect · total.table: stations → busy").click();
			await expect(total(fresh)).toHaveText("4");
			await expect(fresh.getByRole("article", { name: "busy" })).toContainText(
				"South",
			);
		} finally {
			await fresh.close();
		}
	}
});
test("editing a pasted value preserves quoted line endings", async ({
	page: p,
}) => {
	await start(p);
	await menu(p, "New Project");
	await p.getByText("Paste table", { exact: true }).click();
	const field = p.getByLabel("Table data");
	const raw = 'Station\tTrips\r\n"A\nB"\t1\r\n"A\r\nB"\t1\r\n"Sou\rth"\t4';
	const pasteRaw = (content = raw) =>
		field.evaluate((el, text) => {
			const clipboardData = new DataTransfer();
			clipboardData.setData("text/plain", text);
			el.dispatchEvent(
				new ClipboardEvent("paste", {
					clipboardData,
					bubbles: true,
					cancelable: true,
				}),
			);
		}, content);
	await pasteRaw();
	await field.press("ControlOrMeta+a");
	await field.press("Backspace");
	await expect(field).toHaveValue("");
	await expect(button(p, "Preview table")).toBeDisabled();
	await pasteRaw();
	await field.evaluate((element: HTMLTextAreaElement) => {
		const start = element.value.indexOf('"A');
		element.setSelectionRange(start, element.value.indexOf('"A', start + 1));
	});
	await field.press("Delete");
	await field.evaluate((element: HTMLTextAreaElement) => {
		const index = element.value.indexOf('th"');
		element.setSelectionRange(index, index);
	});
	await field.press("Enter");
	await expect(field).toHaveValue('Station\tTrips\n"A\nB"\t1\n"Sou\n\nth"\t4');
	await field.press("ControlOrMeta+End");
	await field.press("Backspace");
	await field.press("5");
	await button(p, "Preview table").click();
	await button(p, "Use table").click();
	await waitForImport(p);
	await expect(total(p)).toHaveText("6");
	expect(JSON.parse(await save(p, true)).tsv).toBe(
		'Station\tTrips\r\n"A\r\nB"\t1\r\n"Sou\r\r\nth"\t5',
	);
	await menu(p, "New Project");
	await p.getByText("Paste table", { exact: true }).click();
	const lf = 'Station\tTrips\n"A\nB"\t2';
	await pasteRaw(lf.replace("A\nB", "A\r\nB"));
	await button(p, "Preview table").click();
	await field.press("ControlOrMeta+a");
	await pasteRaw(lf);
	await expect(button(p, "Use table")).toHaveCount(0);
	await button(p, "Preview table").click();
	await button(p, "Use table").click();
	await waitForImport(p);
	await expect(total(p)).toHaveText("2");
	expect(JSON.parse(await save(p, true)).tsv).toBe(lf);
});
test("rejects bad rows, keeps zero and blocks text arithmetic", async ({
	page: p,
}) => {
	await start(p);
	await menu(p, "New Project");
	await preview(p, "A\tB\n1");
	await expect(p.getByRole("alert")).toContainText("Row 2");
	await p.getByLabel("Table data").fill("Trips\n9007199254740993");
	await button(p, "Preview table").click();
	await expect(p.getByRole("alert")).toContainText("Row 2 — Trips");
	await expect(button(p, "Use table")).toHaveCount(0);
	await button(p, "Cancel").click();
	await expect(total(p)).toHaveText("596");
	await menu(p, "New Project");
	await preview(p, "Trips\tStation\n0\tA\n\tB\n4\tC");
	await button(p, "Use table").click();
	await waitForImport(p);
	await expect(total(p)).toHaveText("4");
	await button(p, "Profile for stations").click();
	await expect(
		p.getByRole("row", { name: /Trips/ }).getByRole("cell"),
	).toHaveText(["1", "2", "0", "4", "2"]);
	await menu(p, "New Project");
	await preview(p, `${data}\nLast\tunknown`);
	await expect(p.getByText(/Sum and Filter require/)).toBeVisible();
	await button(p, "Use table").click();
	await waitForImport(p);
	await expect(total(p)).toHaveCount(0);
	await openCode(p);
	const editor = p.getByLabel("Workflow source");
	await editor.press("ControlOrMeta+End");
	await p.keyboard.insertText('\ntotal = sum(stations, column="Trips")');
	await expect(p.getByRole("alert")).toContainText("numeric Trips");
});
