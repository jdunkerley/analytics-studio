import { expect, test } from "@playwright/test";

test("loads the example and keeps its source accessible when folded", async ({
	page,
}) => {
	await page.goto("/");
	await expect(page.getByRole("table", { name: "stations" })).toBeVisible();
	const toggle = page.getByRole("button", { name: "Expression for stations" });
	await toggle.press("Enter");
	await expect(
		page.getByText('sample("Bike trips")', { exact: true }),
	).toBeHidden();
	await expect(page.getByRole("table")).toBeVisible();
	await page.getByRole("button", { name: "Code" }).click();
	await expect(
		page.locator("pre").filter({ hasText: /stations = sample/ }),
	).toBeVisible();
	await page.getByRole("button", { name: "Logs" }).click();
	await expect(page.getByText(/Loaded 4 sample/)).toBeVisible();
	await expect(page.getByText("855")).toBeVisible();
});
