import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, test } from "@playwright/test";

test("edits a filtered draft in DuckDB independently of the original", async ({
	page,
}) => {
	const workers: string[] = [];
	page.on("worker", (worker) => workers.push(worker.url()));
	await page.goto("/");
	const examples = page.getByRole("combobox", { name: "Example" });
	await expect(page.getByText("855", { exact: true })).toBeVisible();
	expect(workers).toHaveLength(0);
	await examples.selectOption("filter");
	const total = page.getByRole("article", { name: "total" });
	await expect(total).toContainText("596", { timeout: 15000 });
	const editor = page.getByRole("textbox", { name: "Workflow source" });
	const replace = async (text: string) => {
		await editor.click();
		await page.keyboard.press("ControlOrMeta+a");
		await page.keyboard.insertText(text);
	};
	const apply = page.getByRole("button", { name: "Apply" });
	const discard = page.getByRole("button", { name: "Discard" });
	const rows = page.getByRole("table", { name: "busy" }).getByRole("row");
	const source = evaluateBikeTrips(160).source;
	await replace(source);
	await expect(total).toContainText("757");
	await expect(rows).toHaveCount(4);
	await expect(rows.last()).toContainText("South Park");
	await expect(page.getByText("Draft", { exact: true })).toBeVisible();
	await discard.click();
	await expect(total).toContainText("596");
	await page.getByRole("button", { name: "Logs" }).click();
	await expect(page.getByText(/DuckDB-Wasm · minimum 160/)).toContainText(
		"total 757",
	);
	await page.getByRole("button", { name: "Code" }).click();
	await replace(source);
	await expect(total).toContainText("757");
	await apply.click();
	await replace(source.replace("160", ""));
	await expect(page.getByRole("alert")).toContainText("Line 2");
	await expect(page.getByText(/Stale results/)).toBeVisible();
	await expect(apply).toBeDisabled();
	await page.getByRole("button", { name: "Logs" }).click();
	await expect(page.getByText(/Revision .* failed/)).toContainText("Line 2");
	await page.getByRole("button", { name: "Code" }).click();
	await expect(total).toContainText("757");
	await examples.selectOption("original");
	await expect(page.getByText("855", { exact: true })).toBeVisible();
	await examples.selectOption("filter");
	await expect(page.getByRole("alert")).toBeVisible();
	await discard.click();
	await expect(editor).toContainText("minimum = 160");
	await replace(`${source}\n# retain this`);
	await expect(apply).toBeEnabled();
	await page.getByRole("button", { name: "Logs" }).click();
	await expect(
		page.getByText(/Reused the filter and sum results/),
	).toContainText("DuckDB-Wasm · minimum 160 · 3 rows · total 757");
	await page.getByRole("button", { name: "Code" }).click();
	await expect(editor).toContainText("# retain this");
	await apply.click();
	await editor.press("ControlOrMeta+z");
	await expect(editor).not.toContainText("# retain this");
	await expect(editor).toContainText("minimum = 160");
	await discard.click();
	await expect(editor).toContainText("# retain this");
	for (const [minimum, value, count] of [
		[212, 596, 2],
		[300, 384, 1],
		[500, 0, 0],
	] as const) {
		await replace(evaluateBikeTrips(minimum).source);
		await expect(total.getByText(String(value), { exact: true })).toBeVisible();
		await expect(rows).toHaveCount(count + 1);
	}
	await discard.click();
	await expect(total).toContainText("757");
	await expect(editor).toContainText("# retain this");
	expect(workers.filter((url) => url.includes("duckdb"))).toHaveLength(1);
});

test("a failed editor download leaves the original workflow available", async ({
	page,
}) => {
	await page.route("**/source-editor-*.js", (route) => route.abort());
	await page.goto("/");
	const examples = page.getByRole("combobox", { name: "Example" });
	await examples.selectOption("filter");
	await expect(page.getByRole("alert")).toContainText(
		"Could not load the editor",
		{ timeout: 15000 },
	);
	await examples.selectOption("original");
	await expect(page.getByText("855", { exact: true })).toBeVisible();
});
