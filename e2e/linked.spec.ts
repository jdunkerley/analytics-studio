import { expect, test } from "@playwright/test";
import { editAction, openCode, openExample } from "./menus";

test("links graph edits, Code and document history by stable identity", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "filter");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const editor = page.getByRole("textbox", { name: "Workflow source" });
	const selected = async (value: string) => {
		await editor.evaluate((element) => element.focus());
		await expect
			.poll(() => page.evaluate(() => window.getSelection()?.toString()))
			.toBe(value);
	};
	const total = page.getByRole("article", { name: "total" });
	await expect(total).toContainText("596", { timeout: 15000 });
	const write = async (text: string) => {
		await editor.evaluate((element) => element.focus());
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.insertText(text);
	};
	await openCode(page);
	await editor.press("ControlOrMeta+End");
	await expect(total).toHaveAttribute("data-selected", "true");
	await button("Actions for minimum").click();
	await button("Show in Code").click();
	await expect
		.poll(() => page.evaluate(() => window.getSelection()?.toString()))
		.toBe("200");
	await page.keyboard.insertText("160");
	await expect(total).toContainText("757");

	await button("Expression for minimum").click();
	await button("Rename minimum").click();
	await page.getByLabel("Name", { exact: true }).fill("busy");
	await page.keyboard.press("Enter");
	await expect(page.getByRole("alert")).toContainText("Duplicate");
	await page.getByLabel("Name", { exact: true }).fill("minimum");
	await page.keyboard.press("Enter");
	await button("Rename minimum").click();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await page.getByLabel("Name", { exact: true }).fill("limit");
	await page.getByLabel("Name", { exact: true }).press("Enter");
	await expect(button("Expression for limit")).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await button("Expression for limit").click();
	await page
		.getByRole("article", { name: "limit", exact: true })
		.getByRole("spinbutton", { name: "Value" })
		.fill("300");
	await page
		.getByRole("article", { name: "limit", exact: true })
		.getByRole("spinbutton", { name: "Value" })
		.press("Enter");
	await expect(total).toContainText("384");
	await button("Expression for limit").click();
	await expect(total).toContainText("384");
	await expect(editor).toContainText("at_least=limit");
	await selected("300");
	await expect(page.getByRole("article", { name: "limit" })).toHaveAttribute(
		"data-selected",
		"true",
	);
	await expect(button("Expression for limit")).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await button("Result for busy").click();
	await editAction(page, "Undo");
	await expect(total).toContainText("757");
	await expect(editor).toContainText("limit = 160");
	await selected("160");
	await editAction(page, "Redo");
	await selected("300");
	await expect(total).toContainText("384");
	const lines = await editor.locator(".cm-line").allTextContents();
	const reordered = [lines[1], lines[0], ...lines.slice(2)]
		.join("\n")
		.replaceAll("limit", "cutoff");
	await write(reordered);

	await expect(button("Expression for cutoff")).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await expect(page.getByRole("article", { name: "cutoff" })).toHaveAttribute(
		"data-selected",
		"true",
	);
	await write(
		reordered.replace(/stations|cutoff/g, (x) =>
			x === "stations" ? "cutoff" : "stations",
		),
	);
	page.once("dialog", async (dialog) => {
		await dialog.dismiss();
	});

	await expect(editor).toContainText("cutoff = 300");
	await button("Actions for cutoff").click();
	await button("Show in Code").click();
	await editor.press("ControlOrMeta+End");
	await page.keyboard.insertText(" # temporary");
	await editAction(page, "Undo");
	await expect(total).toHaveAttribute("data-selected", "true");
	await selected('sum(busy, column="Trips")');
});
