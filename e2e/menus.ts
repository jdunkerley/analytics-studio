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

/** Code starts closed on every project. */
export async function openCode(page: Page) {
	await page.getByRole("button", { name: "Code", exact: true }).click();
}
export async function chooseTheme(page: Page, name: string) {
	await page.getByRole("combobox", { name: "Theme" }).click();
	await page.getByRole("option", { name, exact: true }).click();
}
