import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { written } from "../src/test/saved-projects";
import {
	chooseFile,
	editAction,
	exportProject,
	openExample,
	projectFile,
	replaceProject,
} from "./menus";

function button(p: Page, name: string) {
	return p.getByRole("button", { name, exact: true });
}
function total(p: Page) {
	return p.getByRole("article", { name: "total" });
}
async function start(p: Page) {
	await p.goto("/");
	await openExample(p, "filter");
	await expect(total(p)).toContainText("596", { timeout: 15000 });
}
async function save(p: Page, include = false) {
	await p.getByLabel("File", { exact: true }).click();
	await button(p, "Export project").click();
	await expect(
		p.getByRole("dialog", { name: "Export project" }).getByRole("checkbox"),
	).toBeFocused();
	if (include) await p.getByLabel(/Include data/).check();
	const download = p.waitForEvent("download");
	await button(p, "Download project").click();
	await expect(p.getByLabel("File", { exact: true })).toBeFocused();
	const text = await readFile(await (await download).path(), "utf8");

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
	await p.getByLabel("File", { exact: true }).click();
	await button(p, "Open Project").click();
	await expect(
		p.getByRole("dialog", { name: "Open Project" }).getByLabel("Workflow file"),
	).toBeFocused();
	await p.getByLabel("Workflow file").setInputFiles(file(text));
}
test("open a saved workflow in a fresh context, select its expression, edit and undo", async ({
	page,
	browser,
}) => {
	await start(page);
	await button(page, "Actions for minimum").click();
	await button(page, "Show in Code").click();
	await page.keyboard.insertText("160");
	await expect(total(page)).toContainText("757");
	await button(page, "Change expression for busy").click();
	await page
		.getByLabel("Expression", { exact: true })
		.fill('stations.filter(column="Trips", at_least=200)');
	await page.keyboard.press("Enter");
	await expect(total(page)).toContainText("596");
	await button(page, "Add step from minimum").click();
	await button(page, "Connect minimum to an input…").click();
	await button(page, "Connect · busy.at_least: 200 → minimum").click();
	await expect(total(page)).toContainText("757");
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
		await expect(p.locator('[data-history="undo"]')).toBeDisabled();
		await button(p, "Actions for busy").click();
		await button(p, "Show in Code").click();
		await expect
			.poll(() => p.evaluate(() => window.getSelection()?.toString()))
			.toBe('stations.filter(column="Trips", at_least=minimum)');
		await p
			.getByRole("article", { name: "minimum", exact: true })
			.getByRole("spinbutton", { name: "Value" })
			.fill("300");
		await p.keyboard.press("Enter");
		await expect(total(p)).toContainText("384");
		await editAction(p, "Undo");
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
	await button(p, "Actions for minimum").click();
	await button(p, "Show in Code").click();
	await p.keyboard.insertText("160");
	await expect(total(p)).toContainText("757");
	await choose(p, "{");
	await expect(p.getByRole("alert")).toContainText("JSON");
	await p
		.getByLabel("Workflow file")
		.setInputFiles(file(text.replace("bike-trips", "unknown")));
	await expect(p.getByRole("alert")).toContainText("unavailable adapter");
	await p.getByLabel("Workflow file").setInputFiles(file(text));
	await expect(button(p, "Open workflow")).toBeEnabled();

	await button(p, "Cancel").click();
	await expect(total(p)).toContainText("757");
	await expect(p.locator('[data-history="undo"]')).toBeEnabled();
	await choose(p, text);
	await button(p, "Open workflow").click();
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
	const example = p.getByLabel("File", { exact: true });
	await openExample(p, "filter");
	await openExample(p, "original");
	await expect(
		p.getByRole("dialog", { name: "Open Project", includeHidden: true }),
	).toBeAttached();
	await example.focus();
	await expect(example).toBeFocused();
	await openExample(p, "filter");
	await expect(p.getByText("Missing input · Stations")).toBeVisible();
	expect(
		await p.evaluate(() => localStorage.getItem("studio.current")),
	).not.toContain("Private station");
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/recovery13.png" });
	await p.keyboard.press("Escape");
	await expect(p.getByLabel("File", { exact: true })).toBeFocused();
	await expect(p.getByText(/Use Open Project to reconnect/)).toBeVisible();
	await expect(p.getByRole("textbox", { name: "Workflow source" })).toHaveCount(
		0,
	);
	await p.getByLabel("File", { exact: true }).click();
	await button(p, "Export project").click();
	await expect(p.getByRole("checkbox")).toHaveCount(0);
	const download = p.waitForEvent("download");
	await button(p, "Download stored workflow").click();
	await expect(p.getByLabel("File", { exact: true })).toBeFocused();
	expect(await readFile(await (await download).path(), "utf8")).toBe(plain);
	expect(await p.evaluate(() => localStorage.getItem("studio.current"))).toBe(
		plain,
	);
	await choose(p, embedded);
	await expect(p.getByText("Missing input · Stations")).toHaveCount(0);
	await button(p, "Open workflow").click();
	await expect(total(p)).toContainText("621");
});
test("live card expressions, recovery and reload", async ({ page: p }) => {
	await start(p);
	await expect(button(p, "Apply")).toHaveCount(0);
	await expect(button(p, "Discard")).toHaveCount(0);
	await expect(p.getByRole("button", { name: /^Edit / })).toHaveCount(0);
	await button(p, "Change expression for busy").click();
	const input = p.getByRole("textbox", { name: "Expression", exact: true });
	await input.fill('stations.filter(column="Trips", at_least=300)');
	await input.press("Tab");
	await expect(total(p)).toContainText("384");
	await button(p, "Change expression for busy").click();
	await input.fill("broken");
	await input.press("Enter");
	await expect(p.getByRole("alert")).toBeVisible();
	await input.press("Escape");
	await p.reload();
	await openExample(p, "filter");
	await expect(total(p)).toContainText("384");
	await button(p, "Inspector").click();
	await expect(
		p.getByRole("complementary", { name: "Inspector" }),
	).toContainText("stations");
});
test("a competing tab cannot overwrite a project during replacement", async ({
	page: p,
}) => {
	await start(p);
	await p.setViewportSize({ width: 750, height: 800 });
	await expect(
		p.getByRole("heading", { name: "Analytics Studio" }),
	).toBeVisible();
	const other = await p.context().newPage();
	await other.goto("/");
	await other.evaluate(
		() =>
			new Promise<void>((ready) => {
				void navigator.locks.request(
					"studio.current",
					() =>
						new Promise<void>((release) => {
							window.addEventListener(
								"release",
								() => {
									localStorage.setItem("studio.current", "other project");
									release();
								},
								{ once: true },
							);
							ready();
						}),
				);
			}),
	);
	await p.getByLabel("File", { exact: true }).click();
	await button(p, "New Project").click();
	await button(p, "Start empty").click();
	await expect(
		p.getByRole("heading", { name: "Start a workflow" }),
	).toBeVisible();
	await expect
		.poll(() =>
			p.evaluate(async () =>
				(await navigator.locks.query()).pending?.some(
					(lock) => lock.name === "studio.current",
				),
			),
		)
		.toBe(true);
	await other.evaluate(() => window.dispatchEvent(new Event("release")));
	await expect(p.getByRole("alert")).toContainText("changed in another tab");
	expect(await p.evaluate(() => localStorage.getItem("studio.current"))).toBe(
		"other project",
	);
	expect(
		await p.evaluate(() =>
			window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
		),
	).toBe(false);
	await other.close();
});
test("puts the focus on Cancel once a file has been read, on every project", async ({
	page: p,
}) => {
	await start(p);
	await p.evaluate(() => {
		const read = File.prototype.arrayBuffer;
		// Long enough for the browser to take the focus from the disabled picker.
		File.prototype.arrayBuffer = async function () {
			await new Promise((resolve) => setTimeout(resolve, 200));
			return read.call(this);
		};
	});
	for (const [example, text] of [
		["filter", written.bikeExport],
		["structured", written.structuredExport],
	] as const) {
		await openExample(p, example);
		await chooseFile(p, projectFile(text));
		await expect(button(p, "Open workflow")).toBeEnabled();
		await expect(button(p, "Cancel")).toBeFocused();
		// A file that is refused leaves the focus there too.
		await p
			.getByRole("dialog", { name: "Open Project" })
			.getByLabel("Workflow file")
			.focus();
		await p
			.getByRole("dialog", { name: "Open Project" })
			.getByLabel("Workflow file")
			.setInputFiles(projectFile("{"));
		await expect(p.getByRole("dialog").getByRole("alert")).toBeVisible();
		await expect(button(p, "Cancel")).toBeFocused();
		await p.keyboard.press("Enter");
		await expect(p.getByRole("dialog")).toHaveCount(0);
	}
});
test("shows a warning about saving in full at any width, without covering the canvas", async ({
	page: p,
}) => {
	await start(p);
	await openExample(p, "structured");
	await button(p, "Add source").click();
	await button(p, "Table").click();
	await p.evaluate(() =>
		navigator.locks.request("studio.structured", () => {
			localStorage.setItem("studio.structured", "newer work");
			localStorage.setItem("studio.current", "newer work");
		}),
	);
	for (const [example, card] of [
		["structured", "table"],
		["filter", "minimum"],
	] as const) {
		await openExample(p, example);
		await button(p, `Rename ${card}`).click();
		await p.getByLabel("Name", { exact: true }).fill("renamed");
		await p.keyboard.press("Enter");
		const warning = p
			.getByText(/Project changed in another tab/)
			.filter({ visible: true });
		await expect(warning).toBeVisible();
		for (const width of [390, 1280]) {
			await p.setViewportSize({ width, height: 780 });
			await expect
				.poll(async () => {
					const box = await warning.boundingBox();
					const canvas = await p.locator(".canvas:visible").boundingBox();
					if (!box || !canvas) return "hidden";
					if (box.x < 0 || box.x + box.width > width) return "cut off";
					return box.y + box.height > canvas.y ? "covers the canvas" : "clear";
				})
				.toBe("clear");
		}
	}
});
test("opens what an earlier Studio saved in the browser and exported", async ({
	page: p,
}) => {
	test.setTimeout(60000);
	const card = (name: string) => p.getByRole("article", { name, exact: true });
	const stored = (key: string) =>
		p.evaluate((name) => localStorage.getItem(name), key);
	const structured = async () => {
		await expect(p.locator(".canvas:visible [data-node]")).toHaveCount(5);
		await expect(button(p, "table · Missing")).toBeVisible();
		await expect(button(p, "minimum · number")).toBeVisible();
		await expect(button(p, "minimum · 1.5")).toBeVisible();
		await expect(card('Café "sales"  2026')).toBeVisible();
	};
	await p.goto("/");
	await p.evaluate((saved) => {
		localStorage.setItem("studio.structured", saved.structuredSaved);
		localStorage.setItem("studio.current", saved.bikeSaved);
	}, written);
	await p.reload();
	await openExample(p, "structured");
	await structured();
	await openExample(p, "filter");
	await expect(total(p)).toContainText("757", { timeout: 15000 });
	// Nothing is written until the user changes something.
	expect(await stored("studio.structured")).toBe(written.structuredSaved);
	expect(await stored("studio.current")).toBe(written.bikeSaved);

	for (const text of [
		written.bikeMissingSaved,
		written.bikeMissingExportData,
	]) {
		await replaceProject(p, projectFile(text));
		await expect(p.getByText("Missing table")).toBeVisible();
	}
	await replaceProject(p, projectFile(written.bikeLiteralSaved));
	await expect(total(p)).toContainText("596");
	await replaceProject(p, projectFile(written.bikePastedExportData));
	await expect(total(p)).toContainText("621");
	await replaceProject(p, projectFile(written.bikeExternalExportData));
	await expect(total(p)).toContainText("621");
	await expect(card("stations")).toContainText("North, 1");
	for (const text of [written.bikeExport, written.bikeExportData]) {
		await replaceProject(p, projectFile(text));
		await expect(total(p)).toContainText("757");
	}
	await openExample(p, "structured");
	await button(p, "Add source").click();
	await button(p, "Table").click();
	await expect(card("table")).toBeVisible();
	await replaceProject(p, projectFile(written.structuredExport));
	await structured();
	// It is also written as before.
	const path = await exportProject(p);
	expect(await readFile(path, "utf8")).toBe(written.structuredExport);

	await p.evaluate((saved) => {
		localStorage.setItem("studio.current", saved.bikeExternalSaved);
	}, written);
	await p.reload();
	await openExample(p, "filter");
	await expect(p.getByText("Missing input · Stations")).toBeVisible();
	await p.keyboard.press("Escape");
	expect(await stored("studio.current")).toBe(written.bikeExternalSaved);
});
