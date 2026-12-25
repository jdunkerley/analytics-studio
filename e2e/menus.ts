import { expect, type Page } from "@playwright/test";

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

export const projectFile = (text: string) => ({
	name: "project.json",
	mimeType: "application/json",
	buffer: Buffer.from(text),
});
/** Choose a file in Open Project. The user still has to agree before it replaces anything. */
export async function chooseFile(
	page: Page,
	file: string | ReturnType<typeof projectFile>,
) {
	await page.getByLabel("File", { exact: true }).click();
	await page.getByRole("button", { name: "Open Project", exact: true }).click();
	await page
		.getByRole("dialog", { name: "Open Project" })
		.getByLabel("Workflow file")
		.setInputFiles(file);
}
/** Open a file in place of the project on show. */
export async function replaceProject(
	page: Page,
	file: Parameters<typeof chooseFile>[1],
) {
	await chooseFile(page, file);
	await page
		.getByRole("button", { name: "Open workflow", exact: true })
		.click();
	await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 15000 });
}
/** Download the project on show. Gives the path of the file. */
export async function exportProject(page: Page) {
	await page.getByLabel("File", { exact: true }).click();
	await page
		.getByRole("button", { name: "Export project", exact: true })
		.click();
	const download = page.waitForEvent("download");
	await page
		.getByRole("button", { name: "Download project", exact: true })
		.click();
	return (await download).path();
}

/** Code starts closed on every project. */
export async function openCode(page: Page) {
	await page.getByRole("button", { name: "Code", exact: true }).click();
}
export async function chooseTheme(page: Page, name: string) {
	await page.getByRole("combobox", { name: "Theme" }).click();
	await page.getByRole("option", { name, exact: true }).click();
}
