import { expect, test } from "@playwright/test";

test("live project opens in the shared Studio workspace", async ({ page }) => {
	test.skip(
		!process.env.ENSO_BIN || !process.env.ENSO_IDE_ROOT,
		"Requires ENSO_BIN and ENSO_IDE_ROOT",
	);
	test.setTimeout(150000);
	await page.goto("/");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	await page.getByLabel("File", { exact: true }).click({ timeout: 5000 });
	await button("Enso tables").click({ timeout: 3000 });
	const trips = page.getByRole("article", { name: "trips", exact: true });
	await expect(trips.or(page.getByRole("alert"))).toBeVisible({
		timeout: 120000,
	});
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
	await page.getByLabel("File", { exact: true }).click({ timeout: 5000 });
	await button("Bike trips").click();
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("article", { name: "count", exact: true }),
	).toHaveCount(0);
});
