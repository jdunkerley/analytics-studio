import { expect, test } from "@playwright/test";
import { openExample } from "./menus";

test("theme panel aligns with the toolbar and supports keyboard and dismissal", async ({
	page,
}) => {
	await page.goto("/");
	const trigger = page.getByRole("combobox", { name: "Theme" });
	const panel = page.getByRole("listbox", { name: "Theme" });
	const option = (name: string) =>
		page.getByRole("option", { name, exact: true });
	await page.getByLabel("File", { exact: true }).click();
	await trigger.click();
	await expect(panel).toBeVisible();
	await expect(page.locator(".studio-menu[open]")).toHaveCount(0);
	await expect(panel.getByRole("option")).toHaveText([
		"System",
		"Light",
		"Dark",
	]);
	await expect(option("System")).toHaveAttribute("aria-selected", "true");
	await page.keyboard.press("Escape");
	await expect(trigger).toBeFocused();
	await trigger.press("Space");
	await expect(option("System")).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect(trigger).toHaveAccessibleDescription("Light");
	await expect(panel).toBeHidden();
	await trigger.press("Enter");
	await expect(option("Light")).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Escape");
	await expect(trigger).toHaveAccessibleDescription("Light");
	await page.setViewportSize({ width: 390, height: 760 });
	await openExample(page, "structured");
	const before = await trigger.boundingBox();
	await trigger.click();
	await expect(panel).toBeVisible();
	const box = await page.locator(".select-popup").boundingBox();
	if (!before || !box) throw Error("Missing theme panel");
	expect(box.x).toBeGreaterThan(0);
	expect(box.x + box.width).toBeLessThanOrEqual(390);
	expect(Math.abs(box.x + box.width - before.x - before.width)).toBeLessThan(2);
	expect(box.y).toBeGreaterThan(before.y + before.height);
	expect(await trigger.boundingBox()).toEqual(before);
	await page.mouse.click(5, 300);
	await expect(panel).toBeHidden();
	await expect(trigger).toHaveAccessibleDescription("Light");
});

test.describe("touch themes", () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });
	test("changes the live theme when storage is blocked", async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(Storage.prototype, "setItem", {
				value() {
					throw new Error("Storage unavailable");
				},
			});
		});
		await page.emulateMedia({ colorScheme: "light" });
		await page.goto("/");
		const trigger = page.getByRole("combobox", { name: "Theme" });
		await trigger.tap();
		await page.getByRole("option", { name: "Dark", exact: true }).tap();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(trigger).toHaveAccessibleDescription("Dark");
	});
});
