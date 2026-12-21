import { expect, test } from "@playwright/test";

test("build, inspect and reopen a workflow by keyboard", async ({
	page: p,
}) => {
	test.setTimeout(60000);
	await p.goto("/");
	await expect(p.getByRole("article").first()).toBeVisible();
	await expect(
		p.locator(".read-only path[data-producer='stations']"),
	).toHaveCount(1);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/readonly36.png", fullPage: true });
	await p.keyboard.press("Tab");
	await expect(p.getByLabel("File", { exact: true })).toBeFocused();
	await p.keyboard.press("Enter");
	await p.keyboard.press("Tab");
	await p.keyboard.press("Tab");
	await expect(
		p.getByRole("button", { name: "Filtered bike trips" }),
	).toBeFocused();
	await p.keyboard.press("Enter");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const card = (name: string) => p.getByRole("article", { name, exact: true });
	const enter = async (name: string) => {
		await expect(b(name)).toBeEnabled({ timeout: 15000 });
		for (
			let i = 0;
			i < 65 &&
			!(await b(name).evaluate((el) => el === document.activeElement));
			i++
		)
			await p.keyboard.press("Tab");
		await expect(b(name)).toBeFocused();
		await p.keyboard.press("Enter");
	};
	await p.getByLabel("File", { exact: true }).press("Enter");
	await enter("New Project");
	await enter("Start empty");
	await expect(b("Add source")).toBeFocused({ timeout: 15000 });
	await expect(p.getByRole("article")).toHaveCount(0);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/empty12.png" });
	async function pick(query: string, button: string) {
		await enter("Add source");
		await expect(p.getByRole("searchbox")).toBeFocused();
		await p.keyboard.type(query);
		await p.keyboard.press("Tab");
		await expect(b(button)).toBeFocused();
		await p.keyboard.press("Enter");
		await expect(p.getByLabel("Step name")).toBeFocused();
	}
	await pick("bike", "Bike trips");
	await enter("Add");
	await expect(card("stations")).toContainText("Riverside");
	await expect(b("Add source")).toBeFocused();
	const slot = p.locator(".canvas .source-slot");
	await expect(slot).toContainText("+ Source");
	await expect(slot).toHaveCSS("grid-column-start", "2");
	await p.setViewportSize({ width: 750, height: 800 });
	await b("Add source").scrollIntoViewIfNeeded();
	await expect(b("Add source")).toBeInViewport();
	await p.setViewportSize({ width: 1280, height: 900 });
	await pick("num", "Number");
	await expect(b("Add")).toBeDisabled();
	await p.keyboard.press("Tab");
	await p.keyboard.type("200");
	await enter("Add");
	await expect(card("minimum")).toContainText("200");
	await expect(card("minimum")).toHaveCSS("grid-column-start", "2");
	await expect(slot).toHaveCSS("grid-column-start", "3");
	await pick("fil", "Filter · from stations");
	await expect(p.getByRole("combobox", { name: "at_least" })).toHaveValue(
		"minimum",
	);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/filter12.png" });
	await p.keyboard.press("Tab");
	await p.keyboard.press("Tab");
	await expect(p.getByRole("combobox", { name: "at_least" })).toBeFocused();
	await p.keyboard.press("End");
	await expect(b("Add")).toBeDisabled();
	await p.keyboard.press("Tab");
	await p.keyboard.type("300");
	await enter("Add");
	await expect(card("busy")).toContainText("1 of 1 row");
	await p.getByLabel("Edit", { exact: true }).press("Enter");
	await enter("Undo");
	await pick("filter", "Filter · from stations");
	await enter("Add");
	await expect(card("busy")).toContainText("2 of 2 rows");
	await enter("Logs");
	await expect(p.getByText(/^Evaluation \d+ · DuckDB-Wasm/)).toContainText(
		"2 rows",
	);
	await expect(p.getByText(/^Evaluation \d+ · DuckDB-Wasm/)).not.toContainText(
		/total|sum/,
	);
	await enter("Code");
	await pick("sum", "Sum · from busy");
	await enter("Add");
	await expect(card("total")).toContainText("596");
	await expect(b("Add source")).toBeFocused();
	await enter("Profile for busy");
	await expect(card("busy")).toContainText("298");
	await p.getByLabel("File", { exact: true }).press("Enter");
	await enter("New Project");
	await expect(b("Start empty")).toBeVisible();
	await enter("Cancel");
	await p.getByLabel("File", { exact: true }).press("Enter");
	await enter("Export project");
	const download = p.waitForEvent("download");
	await enter("Download project");
	const path = await (await download).path();
	await p.getByLabel("File", { exact: true }).press("Enter");
	await enter("Open Project");
	await p.getByLabel("Workflow file").setInputFiles(path);
	await enter("Open workflow");
	await expect(p.locator('[data-history="undo"]')).toBeDisabled({
		timeout: 15000,
	});
	await enter("Trace busy at_least to minimum");
	await expect(card("minimum")).toBeFocused();
	await enter("Change expression for minimum");
	await p.keyboard.insertText("160");
	await p.keyboard.press("Enter");
	await expect(card("total")).toContainText("757");
});
