import { expect, test } from "@playwright/test";

test("links graph edits, Code and document history by stable identity", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("combobox").selectOption("filter");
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
	await editor.press("ControlOrMeta+End");
	await expect(total).toHaveAttribute("data-selected", "true");
	await button("minimum").click();
	await expect
		.poll(() => page.evaluate(() => window.getSelection()?.toString()))
		.toBe("200");
	await page.keyboard.insertText("160");
	await expect(total).toContainText("757");
	await button("Apply").click();
	await button("Expression for minimum").click();
	await button("Edit minimum").click();
	await page.getByLabel("Name", { exact: true }).fill("busy");
	await button("Update").click();
	await expect(page.getByRole("alert")).toContainText("Duplicate");
	await page.getByLabel("Name", { exact: true }).fill("minimum");
	await button("Update").click();
	await button("Edit minimum").click();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await page.getByLabel("Name", { exact: true }).fill("limit");
	await page.getByLabel("Value", { exact: true }).fill("300");
	await button("Update").click();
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
	await button("Undo").click();
	await expect(total).toContainText("757");
	await expect(editor).toContainText("minimum = 160");
	await selected("160");
	await button("Redo").click();
	await selected("300");
	await expect(total).toContainText("384");
	const lines = await editor.locator(".cm-line").allTextContents();
	const reordered = [lines[1], lines[0], ...lines.slice(2)]
		.join("\n")
		.replaceAll("limit", "cutoff");
	await write(reordered);
	await button("Apply").click();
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
	await button("Apply").click();
	await expect(button("Apply")).toBeEnabled();
	await button("Discard").click();
	await expect(editor).toContainText("cutoff = 300");
	await button("cutoff").click();
	await editor.press("ControlOrMeta+End");
	await page.keyboard.insertText(" # temporary");
	await button("Discard").click();
	await expect(total).toHaveAttribute("data-selected", "true");
	await selected('sum(busy, column="Trips")');
});
