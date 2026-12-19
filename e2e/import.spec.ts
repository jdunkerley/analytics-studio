import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

const data = "Station\tTrips\nNorth\t1\nEast\t\nWest\t1\nSouth\t4";
const button = (p: Page, name: string) =>
	p.getByRole("button", { name, exact: true });
const total = (p: Page) =>
	p.getByRole("article", { name: "total" }).locator(".step-result");
async function start(p: Page) {
	await p.goto("/");
	await p.getByLabel("Example", { exact: true }).selectOption("filter");
	await expect(total(p)).toHaveText("596", { timeout: 15000 });
}
async function menu(p: Page, name: string) {
	await p.getByLabel("Project menu").click();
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
	await expect(total(p)).toHaveText("6");
	await button(p, "Profile for stations").click();
	await expect(
		p.getByRole("row", { name: /Trips/ }).getByRole("cell"),
	).toHaveText(["1", "2", "1", "4", "2"]);
	await button(p, "Actions for total").click();
	await button(p, "Insert filter before total").click();
	await p.getByLabel("Minimum trips").fill("2");
	await button(p, "Insert").click();
	await expect(total(p)).toHaveText("4");
	await expect(p.getByRole("article", { name: "busy" })).toContainText(
		"1 of 1 row",
	);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/result14.png" });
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
	await expect(total(p)).toHaveText("4");
	await button(p, "Profile for stations").click();
	await expect(
		p.getByRole("row", { name: /Trips/ }).getByRole("cell"),
	).toHaveText(["1", "2", "0", "4", "2"]);
	await menu(p, "New Project");
	await preview(p, `${data}\nLast\tunknown`);
	await expect(p.getByText(/Sum and Filter require/)).toBeVisible();
	await button(p, "Use table").click();
	await expect(total(p)).toHaveCount(0);
	const editor = p.getByLabel("Workflow source");
	await editor.press("ControlOrMeta+End");
	await p.keyboard.insertText('\ntotal = sum(stations, column="Trips")');
	await expect(p.getByRole("alert")).toContainText("numeric Trips");
});
