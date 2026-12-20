import { expect, test } from "@playwright/test";

test("edit and reopen a structured graph without Code or execution", async ({
	page: p,
}) => {
	test.setTimeout(45000);
	const queries: string[] = [];
	p.on("request", (r) => {
		if (r.url().includes("duckdb")) queries.push(r.url());
	});
	await p.goto("/");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const card = (name: string) => p.getByRole("article", { name, exact: true });
	const dialog = p.getByRole("dialog", { name: "Graph actions" });
	const click = async (name: string) => b(name).click();
	const add = async (name: string, from?: string) => {
		if (from) await card(from).getByText("+ Step").click();
		else await b("+ Source").press("Enter");
		await b(name).press("Enter");
		await click("Add");
		await expect(dialog).toHaveCount(0);
	};
	await expect(p.getByText("Start a structured graph")).toBeVisible();
	const checkFocus = async () => {
		await expect(b("Save graph")).toBeFocused();
		await p.keyboard.press("Tab");
		await expect(b("Open graph")).toBeFocused();
	};
	await add("Table");
	await checkFocus();
	await add("Filter", "table");
	await add("Join", "filter");
	await add("Table");
	await add("Number");
	await click("Connect from number");
	await click("filter.minimum");
	await b("Connect from table2").dragTo(
		card("join").getByText("right · Unbound"),
	);
	await click("join.right");
	await expect(card("join").getByText("right · table2")).toBeVisible();
	await expect(p.locator(".canvas:visible path[data-producer]")).toHaveCount(4);
	await expect(b("Code")).toHaveCount(0);
	await expect(p.getByRole("table")).toHaveCount(0);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/structured.png" });
	await click("right · table2");
	await click("Swap inputs");
	await click("join.table");
	await expect(card("join").getByText("right · filter")).toBeVisible();
	await click("Undo");
	await expect(card("join").getByText("right · table2")).toBeVisible();
	await click("value · 0");
	await p.getByLabel("Value", { exact: true }).fill("12");
	await click("Set value");
	await expect(b("value · 12")).toBeVisible();
	await click("Actions for table");
	await expect(b("Delete")).toBeDisabled();
	await click("Cancel");
	const download = p.waitForEvent("download");
	await click("Save graph");
	const path = await (await download).path();
	await click("minimum · number");
	await click("Clear input");
	await expect(b("minimum · Unbound")).toBeVisible();
	await click("Undo");
	await expect(b("minimum · number")).toBeVisible();
	await click("Redo");
	await click("Actions for filter");
	await click("join.right");
	await expect(card("join").getByText("right · filter")).toBeVisible();
	await click("Actions for filter");
	await click("Bypass");
	await checkFocus();
	await expect(card("filter")).toHaveCount(0);
	await click("Actions for number");
	await click("Delete");
	await checkFocus();
	await b("+ Source").press("Enter");
	await expect(p.getByLabel("Search operations")).toBeFocused();
	await p.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(card("number")).toHaveCount(0);
	await p.getByLabel("Graph file").setInputFiles({
		name: "invalid.json",
		mimeType: "application/json",
		buffer: Buffer.from("{}"),
	});
	await expect(p.getByRole("alert")).toContainText("unchanged");
	await p.getByLabel("Graph file").setInputFiles(path);
	await expect(b("Cancel")).toBeFocused();
	await click("Replace graph");
	await expect(card("filter")).toHaveAttribute("data-node", "n2");
	await expect(b("minimum · number")).toBeVisible();
	await expect(b("Undo")).toBeDisabled();
	await click("right · table2");
	await click("Insert step");
	await click("Filter");
	await click("Insert");
	await expect(card("filter2")).toBeVisible();
	await click("Actions for filter2");
	await p.getByLabel("Step name").fill("clean");
	await click("Rename");
	await expect(card("clean")).toBeVisible();
	await p.getByLabel("Example", { exact: true }).selectOption("original");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	await expect(card("clean")).toBeVisible();
	expect(queries).toEqual([]);
});

test("structured edits and file replacement preserve the edited Bike project", async ({
	page: p,
}) => {
	const example = p.getByLabel("Example", { exact: true });
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const total = p.getByRole("article", { name: "total", exact: true });
	const stored = () => p.evaluate(() => localStorage.getItem("studio.current"));
	await p.goto("/");
	await example.selectOption("filter");
	await expect(total).toContainText("596", { timeout: 15000 });
	await b("Actions for minimum").click();
	await b("Show in Code").click();
	await p.keyboard.insertText("160");
	await expect(total).toContainText("757");
	await expect.poll(stored).toContain("160");
	const saved = await stored();
	await example.selectOption("structured");
	const download = p.waitForEvent("download");
	await b("Save graph").click();
	const path = await (await download).path();
	await b("+ Source").click();
	await b("Table").click();
	await b("Add").click();
	await expect(b("Actions for table")).toBeVisible();
	await p.getByLabel("Graph file").setInputFiles(path);
	await b("Replace graph").click();
	await expect(p.getByText("Start a structured graph")).toBeVisible();
	await example.selectOption("filter");
	await expect(total).toContainText("757");
	expect(await stored()).toBe(saved);
	await p.reload();
	await example.selectOption("filter");
	await expect(total).toContainText("757");
});
