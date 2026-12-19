import { expect, test } from "@playwright/test";

test("build, inspect and reopen a workflow by keyboard", async ({
	page: p,
}) => {
	test.setTimeout(60000);
	await p.goto("/");
	await expect(p.getByRole("article").first()).toBeVisible();
	await p.keyboard.press("Tab");
	await expect(p.getByRole("combobox", { name: "Example" })).toBeFocused();
	await p.keyboard.press("End");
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
	await enter("New");
	await enter("Start empty");
	await expect(b("Add source")).toBeFocused({ timeout: 15000 });
	await expect(p.getByRole("article")).toHaveCount(0);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/empty12.png" });
	async function pick(query: string, button: string, first = false) {
		await enter(first ? "Add source" : "Add step");
		await expect(p.getByRole("searchbox")).toBeFocused();
		await p.keyboard.type(query);
		await p.keyboard.press("Tab");
		await expect(b(button)).toBeFocused();
		await p.keyboard.press("Enter");
		await expect(p.getByLabel("Step name")).toBeFocused();
	}
	await pick("bike", "Bike trips", true);
	await enter("Apply step");
	await expect(card("stations")).toContainText("Riverside");
	await expect(b("Add step")).toBeFocused();
	await pick("num", "Number");
	await expect(b("Apply step")).toBeDisabled();
	await p.keyboard.press("Tab");
	await p.keyboard.type("200");
	await enter("Apply step");
	await expect(card("minimum")).toContainText("200");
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
	await expect(b("Apply step")).toBeDisabled();
	await p.keyboard.press("Tab");
	await p.keyboard.type("300");
	await enter("Apply step");
	await expect(card("busy")).toContainText("1 of 1 row");
	await enter("Undo");
	await pick("filter", "Filter · from stations");
	await enter("Apply step");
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
	await enter("Apply step");
	await expect(card("total")).toContainText("596");
	await expect(card("total")).toBeFocused();
	await enter("Profile for busy");
	await expect(card("busy")).toContainText("298");
	await enter("New");
	await expect(b("Discard changes and start new")).toBeVisible();
	await enter("Cancel");
	await enter("Save project");
	const download = p.waitForEvent("download");
	await enter("Download project");
	const path = await (await download).path();
	await enter("Mark as saved");
	await enter("Open project");
	await p.getByLabel("Workflow file").setInputFiles(path);
	await enter("Open workflow");
	await expect(b("Undo")).toBeDisabled({ timeout: 15000 });
	await enter("Trace busy at_least to minimum");
	await expect(card("minimum")).toBeFocused();
	await enter("minimum");
	await p.keyboard.insertText("160");
	await enter("Apply");
	await expect(card("total")).toContainText("757");
});
