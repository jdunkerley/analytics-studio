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
		await expect(p.getByRole("dialog")).toHaveCount(0);
	}
	await pick("bike", "Bike trips");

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

	const number = card("minimum").getByRole("spinbutton", { name: "Value" });
	await expect(number).toHaveValue("200");
	await expect(b("Change expression for minimum")).toHaveCount(0);
	await number.fill("210");
	await number.press("Enter");
	await expect(card("minimum")).toContainText("210");
	await expect(b("Add source")).toBeEnabled();
	await expect(number).toBeFocused();
	await number.fill("200");
	await number.press("Enter");
	await expect(card("minimum")).toContainText("200");
	await b("Add source").focus();
	await expect(card("minimum")).toHaveCSS("grid-column-start", "2");
	await expect(slot).toHaveCSS("grid-column-start", "3");
	await pick("fil", "Filter · from stations");
	const input = card("busy").getByRole("spinbutton", { name: /at_least/ });
	await input.focus();
	await p.keyboard.type("300");
	await p.keyboard.press("Enter");
	await expect(card("busy")).toContainText("1 of 1 row");
	await p.getByLabel("Edit", { exact: true }).press("Enter");
	await enter("Undo");
	await pick("filter", "Filter · from stations");
	await card("busy")
		.getByRole("combobox", { name: "at_least" })
		.selectOption("minimum");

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
	await number.focus();
	await p.keyboard.press("ControlOrMeta+a");
	await p.keyboard.insertText("160");
	await p.keyboard.press("Enter");
	await expect(card("total")).toContainText("757");
});
