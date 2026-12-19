import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

function button(p: Page, name: string) {
	return p.getByRole("button", { name, exact: true });
}
function total(p: Page) {
	return p.getByRole("article", { name: "total" });
}
async function start(p: Page) {
	await p.goto("/");
	await p.getByRole("combobox").selectOption("filter");
	await expect(total(p)).toContainText("596", { timeout: 15000 });
}
async function save(p: Page, include = false) {
	await button(p, "Save project").click();
	await expect(
		p.getByRole("dialog", { name: "Save project" }).getByRole("checkbox"),
	).toBeFocused();
	if (include) await p.getByLabel(/Include data/).check();
	const download = p.waitForEvent("download");
	await button(p, "Download project").click();
	const text = await readFile(await (await download).path(), "utf8");
	const confirm = button(p, "Mark as saved");
	if (await confirm.isVisible()) await confirm.click();
	return text;
}
function file(text: string) {
	return {
		name: "private.json",
		mimeType: "application/json",
		buffer: Buffer.from(text),
	};
}
async function choose(p: Page, text: string) {
	await button(p, "Open project").click();
	await expect(
		p.getByRole("dialog", { name: "Open project" }).getByLabel("Workflow file"),
	).toBeFocused();
	await p.getByLabel("Workflow file").setInputFiles(file(text));
}
test("open a saved workflow in a fresh context, select its expression, edit and undo", async ({
	page,
	browser,
}) => {
	await start(page);
	await button(page, "minimum").click();
	await page.keyboard.insertText("160");
	await expect(button(page, "Save project")).toBeDisabled();
	await button(page, "Apply").click();
	const text = await save(page);
	expect(text).not.toMatch(/Riverside|757|logs|history|result|private.json/);
	expect(JSON.parse(await save(page, true)).rows).toHaveLength(4);
	const fresh = await browser.newContext({ baseURL: page.url() });
	try {
		const p = await fresh.newPage();
		await start(p);
		await choose(p, text);
		await button(p, "Open workflow").click();
		await expect(total(p)).toContainText("757", { timeout: 15000 });
		await expect(
			p.getByRole("table", { name: "busy" }).getByRole("row"),
		).toHaveCount(4);
		await expect(button(p, "Undo")).toBeDisabled();
		await button(p, "busy").click();
		await expect
			.poll(() => p.evaluate(() => window.getSelection()?.toString()))
			.toBe('stations.filter(column="Trips", at_least=minimum)');
		await button(p, "Edit minimum").click();
		await p.getByLabel("Value").fill("300");
		await button(p, "Update").click();
		await expect(total(p)).toContainText("384");
		await button(p, "Undo").click();
		await expect(total(p)).toContainText("757");
	} finally {
		await fresh.close();
	}
});
test("protects unsaved work on cancel and invalid files", async ({
	page: p,
}) => {
	await start(p);
	const text = await save(p);
	await button(p, "minimum").click();
	await p.keyboard.insertText("160");
	await button(p, "Apply").click();
	await choose(p, "{");
	await expect(p.getByRole("alert")).toContainText("JSON");
	await p
		.getByLabel("Workflow file")
		.setInputFiles(file(text.replace("bike-trips", "unknown")));
	await expect(p.getByRole("alert")).toContainText("unavailable adapter");
	await p.getByLabel("Workflow file").setInputFiles(file(text));
	await expect(button(p, "Discard changes and open")).toBeEnabled();
	await expect(button(p, "Download project")).toBeVisible();
	await button(p, "Cancel").click();
	await expect(total(p)).toContainText("757");
	await expect(button(p, "Undo")).toBeEnabled();
	await choose(p, text);
	await button(p, "Discard changes and open").click();
	await expect(total(p)).toContainText("596");
});
test("external data travels only by opt-in and can be reconnected explicitly", async ({
	page: p,
}) => {
	await start(p);
	const sample = JSON.parse(await save(p));
	const rows = [
		["Private station", 410],
		["Other", 211],
	];
	const external = {
		...sample,
		input: "external",
		source: sample.source.replace('sample("Bike trips")', 'input("Stations")'),
	};
	await choose(p, JSON.stringify(external));
	await expect(p.getByText("Missing input · Stations")).toBeVisible();
	await expect(button(p, "Open workflow")).toBeDisabled();
	await p
		.getByLabel(/Reconnect Stations/)
		.setInputFiles(file(JSON.stringify(rows)));
	await button(p, "Open workflow").click();
	await expect(total(p)).toContainText("621");
	const plain = await save(p);
	expect(JSON.parse(plain)).toEqual(external);
	expect(plain).not.toMatch(
		/Private station|410|621|private.json|logs|history|result/,
	);
	const embedded = await save(p, true);
	expect(JSON.parse(embedded).rows).toEqual(rows);
	await p.reload();
	await start(p);
	await choose(p, embedded);
	await button(p, "Open workflow").click();
	await expect(total(p)).toContainText("621");
});
