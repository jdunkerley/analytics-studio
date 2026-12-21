import type { Page } from "@playwright/test";

const examples = {
	original: "Bike trips",
	filter: "Filtered bike trips",
	structured: "Structured graph",
};
export async function openExample(page: Page, key: keyof typeof examples) {
	await page.getByLabel("File", { exact: true }).click();
	await page.getByRole("button", { name: examples[key], exact: true }).click();
}
export async function editAction(page: Page, name: "Undo" | "Redo") {
	await page.getByLabel("Edit", { exact: true }).click();
	await page.getByRole("button", { name, exact: true }).click();
}
