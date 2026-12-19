import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, test } from "@playwright/test";

test("profiles follow the full filtered result through stale drafts and discard", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("combobox", { name: "Example" }).selectOption("filter");
	const profile = page.getByRole("button", { name: "Profile for busy" });
	await profile.click();
	const card = page.getByRole("article", { name: "busy" });
	const trips = card.getByRole("row", { name: /Trips/ });
	await expect(trips.getByRole("cell")).toHaveText([
		"0",
		"2",
		"212",
		"384",
		"298",
	]);
	await expect(card).toContainText("All 2 rows · Current");
	const editor = page.getByRole("textbox", { name: "Workflow source" });
	const replace = async (source: string) => {
		await editor.press("ControlOrMeta+a");
		await page.keyboard.insertText(source);
	};
	await replace("incomplete");
	await expect(card).toContainText("All 2 rows · Stale");
	await replace(evaluateBikeTrips(500).source);
	await expect(card).toContainText("All 0 rows · Current");
	await expect(trips.getByText("Unavailable", { exact: true })).toHaveCount(3);
	await expect(
		page
			.getByRole("article", { name: "total" })
			.getByText("0", { exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(trips.getByText("298")).toBeVisible();
	await page.getByRole("button", { name: "Rename minimum" }).click();
	await page.getByLabel("Name", { exact: true }).fill("cutoff");
	await page.getByLabel("Name", { exact: true }).press("Enter");
	await page
		.getByRole("button", { name: "Change expression for cutoff" })
		.click();
	await page.getByLabel("Value", { exact: true }).fill("300");
	await page.keyboard.press("Enter");
	await expect(card).toContainText("All 1 row · Current");
	await expect(trips.getByRole("cell")).toHaveText([
		"0",
		"1",
		"384",
		"384",
		"384",
	]);
	await expect(editor).toContainText("at_least=cutoff");
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(trips.getByText("298")).toBeVisible();
	await profile.click();
	await expect(card.getByText("Market Street")).toBeVisible();
	await expect(editor).toContainText("cutoff = 200");
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(editor).toContainText("minimum = 200");
});
