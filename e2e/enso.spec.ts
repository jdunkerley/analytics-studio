import { expect, test } from "@playwright/test";
import { editAction } from "./menus";

test("live project opens in the shared Studio workspace", async ({ page }) => {
	test.skip(
		!process.env.ENSO_BIN || !process.env.ENSO_IDE_ROOT,
		"Requires ENSO_BIN and ENSO_IDE_ROOT",
	);
	test.setTimeout(270000);
	await page.goto("/");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	await page.getByLabel("File", { exact: true }).click({ timeout: 5000 });
	const opened = page.waitForResponse(
		(r) => r.url().endsWith("/api/studio/open"),
		{ timeout: 120000 },
	);
	await button("Enso tables").click({ timeout: 3000 });
	const trips = page.getByRole("article", { name: "trips", exact: true });
	await expect(trips.or(page.getByRole("alert"))).toBeVisible({
		timeout: 120000,
	});
	expect((await (await opened).json()).graph.capabilities.history).toBe(true);
	await expect(trips.getByRole("table")).toContainText("North");
	await expect(
		page.getByRole("article", { name: "count", exact: true }),
	).toContainText("4");
	await expect(
		page.locator(".stream-graph:visible path[data-producer]"),
	).toHaveCount(1);
	await button("Inspector").click();
	await expect(page.getByLabel("Inspector", { exact: true })).toContainText(
		"4 rows",
	);
	await button("Add step from trips").click({ timeout: 5000 });
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("searchbox").fill("take", { timeout: 7000 });
	const take = button("take · from trips");
	await expect(take).toContainText("Standard.Table.Table.take");
	await take.click();
	await expect(dialog).toContainText("Default · First");
	await dialog.getByLabel("Step name").fill("first");
	await dialog.getByRole("textbox", { name: /whole number/ }).fill("2");
	await dialog.getByLabel("Step name").fill("trips");
	await expect(button("Add")).toBeDisabled();
	await expect(dialog).toContainText("Name already exists.");
	await expect(
		dialog.getByRole("textbox", { name: /whole number/ }),
	).toHaveValue("2");
	await dialog.getByLabel("Step name").fill("first");
	await expect(button("Add")).toBeEnabled();
	await button("Add").click();
	const first = page.getByRole("article", { name: "first", exact: true });
	await expect(first.getByRole("table")).toContainText("East", {
		timeout: 40000,
	});
	await expect(first.getByRole("table")).not.toContainText("West");
	await button("Add step from first").click({ timeout: 5000 });
	await dialog.getByRole("searchbox").fill("row_count");
	await button("row_count · from first").click({ timeout: 5000 });
	await dialog.getByLabel("Step name").fill("size");
	await button("Add").click();
	await expect(
		page.getByRole("article", { name: "size", exact: true }),
	).toContainText("2", { timeout: 40000 });
	const size = page.getByRole("article", { name: "size", exact: true });
	await expect(page.getByText("Read-only", { exact: true })).toHaveCount(0);
	const undo = page.waitForRequest("**/api/studio/undo");
	let releaseUndo!: () => void;
	const holdUndo = new Promise<void>((resolve) => {
		releaseUndo = resolve;
	});
	await page.route(
		"**/api/studio/undo",
		async (route) => {
			await holdUndo;
			await route.continue();
		},
		{ times: 1 },
	);
	await editAction(page, "Undo");
	await undo;
	await expect
		.soft(button("Add step from trips"))
		.toBeDisabled({ timeout: 1500 });
	releaseUndo();
	await expect(size).toHaveCount(0, { timeout: 30000 });
	await expect(first).toBeVisible();
	await editAction(page, "Redo");
	await expect(size).toContainText("2", { timeout: 30000 });
	await button("Add step from trips").click({ timeout: 5000 });
	await dialog.getByRole("searchbox").fill("take");
	await take.click();
	await dialog.getByLabel("Step name").fill("default_take");
	await button("Add").click({ timeout: 5000 });
	const defaultTake = page.getByRole("article", {
		name: "default_take",
		exact: true,
	});
	await expect(defaultTake.getByRole("table")).toContainText("North", {
		timeout: 35000,
	});
	await button("Add step from count").click({ timeout: 5000 });
	await expect(dialog.getByRole("searchbox")).toBeVisible();
	await expect(dialog.locator(".component-choice").first()).toBeVisible();
	await expect(
		dialog
			.locator(".component-choice")
			.filter({ hasText: "On Standard.Base.Data.Numbers.Integer" })
			.first(),
	).toBeVisible();
	await expect(button("take · from count")).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(dialog).not.toBeVisible();
	await button("Add step from count").click({ timeout: 5000 });
	await dialog.getByRole("searchbox").fill("sqrt");
	await expect(button("sqrt · from count")).toHaveCount(1);
	await expect(
		dialog
			.locator(".component-choice")
			.filter({ hasText: "On Standard.Base.Data.Numbers.Number" }),
	).toHaveCount(1);
	await page.keyboard.press("Escape");
	await page.getByLabel("File", { exact: true }).click({ timeout: 5000 });

	await button("Bike trips").click();
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("article", { name: "count", exact: true }),
	).toHaveCount(0);

	await page.getByLabel("File", { exact: true }).click();
	await button("Enso tables").click();
	await expect(trips).toBeVisible({ timeout: 120000 });
	await expect(size).toContainText("2", { timeout: 3500 });
	await expect(first.getByRole("table")).toContainText("East");
	await expect(defaultTake).toBeVisible();
	await page.getByLabel("Edit", { exact: true }).click();
	await expect(button("Undo")).toBeDisabled();
	await expect(button("Redo")).toBeDisabled();
	await page.getByLabel("Edit", { exact: true }).click();
	await button("Add step from trips").click();
	await dialog.getByRole("searchbox").fill("take");
	await take.click();
	await dialog.getByLabel("Step name").fill("keep_draft");
	const adding = page.waitForRequest("**/api/studio/commit");
	let releaseAdd!: () => void;
	const holdAdd = new Promise<void>((resolve) => {
		releaseAdd = resolve;
	});
	await page.route(
		"**/api/studio/commit",
		async (route) => {
			await holdAdd;
			await route.abort();
		},
		{ times: 1 },
	);
	await button("Add").click();
	await adding;
	await page.route("**/api/studio/status", (route) => route.abort());
	await expect(dialog).toContainText("Connection lost", { timeout: 13000 });
	await expect.soft(button("Cancel")).toBeEnabled({ timeout: 1500 });
	await expect(button("Add")).toBeDisabled({ timeout: 13000 });
	await expect(dialog.getByLabel("Step name")).toHaveValue("keep_draft");
	await page.keyboard.press("Escape");
	await expect.soft(dialog).not.toBeVisible({ timeout: 1500 });
	releaseAdd();
	await expect(
		page.locator(".stream-graph:visible").locator(".."),
	).toBeVisible();
	await expect(
		page.locator('section[aria-label="Workflow"]:visible'),
	).toHaveAttribute("data-stale", "true");
	await expect(button("Add step from trips")).toBeDisabled();
});
