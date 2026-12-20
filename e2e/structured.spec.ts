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

	const click = async (name: string) => b(name).click();
	const add = async (name: string, from?: string) => {
		if (from) await b("Add step from " + from).press("Enter");
		else await b("Add source").press("Enter");
		await b(from ? name + " · from " + from : name).press("Enter");
		await click("Add");
		await expect(p.getByRole("dialog")).toHaveCount(0);
	};
	await expect(p.getByText("Start a workflow")).toBeVisible();
	await expect(
		p.getByText("Structured graph", { exact: true }).filter({ visible: true }),
	).toHaveCount(0);
	const checkFocus = async () => {
		await expect(b("Add source")).toBeFocused();
		await p.keyboard.press("Tab");
		await expect(b("Add source")).not.toBeFocused();
	};
	await add("Table");
	await expect(card("table")).toBeFocused();
	await add("Filter", "table");
	await add("Join", "filter");
	await add("Table");
	await add("Number");
	await click("Add step from number");
	await click("Connect number to an input…");
	await click("Connect · filter.minimum");
	await b("Add step from table2").dragTo(
		card("join").getByText("right · Unbound"),
	);
	await click("Connect · join.right");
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
	await click("Change value for number");
	await p.getByLabel("Value", { exact: true }).fill("12");
	await p.keyboard.press("Enter");
	await expect(card("number").getByText("12")).toBeVisible();
	await click("Actions for table");
	await expect(b("Delete")).toBeDisabled();
	await click("Cancel");
	const download = p.waitForEvent("download");
	await p.getByLabel("Project menu").filter({ visible: true }).click();
	await click("Export project");
	const path = await (await download).path();
	await click("minimum · number");
	await click("Clear input");
	await expect(b("minimum · Unbound")).toBeVisible();
	const storedGraph = () =>
		p.evaluate(() => localStorage.getItem("studio.structured"));
	await expect.poll(storedGraph).toContain('"revision":11');
	await click("Undo");
	await expect.poll(storedGraph).toContain('"revision":12');
	await expect(b("minimum · number")).toBeVisible();
	await click("Redo");
	await expect.poll(storedGraph).toContain('"revision":13');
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
	await b("Add source").press("Enter");
	await expect(p.getByLabel("Search operations")).toBeFocused();
	await p.keyboard.press("Escape");
	await expect(p.getByRole("dialog")).toHaveCount(0);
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
	await click("Rename filter2");
	await p.getByLabel("Name", { exact: true }).fill("clean");
	await p.keyboard.press("Enter");
	await expect(card("clean")).toBeVisible();
	await p.getByLabel("Example", { exact: true }).selectOption("original");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	await expect(card("clean")).toBeVisible();
	await p.reload();
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	await expect(card("clean")).toBeVisible();
	await expect(b("Save graph")).toHaveCount(0);
	await expect(p.getByText("+ Step", { exact: true })).toHaveCount(0);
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
	await p.getByLabel("Project menu").filter({ visible: true }).click();
	await b("Export project").click();
	const path = await (await download).path();
	await b("Add source").click();
	await b("Table").click();
	await b("Add").click();
	await expect(b("Actions for table")).toBeVisible();
	await p.getByLabel("Graph file").setInputFiles(path);
	await b("Replace graph").click();
	await expect(p.getByText("Start a workflow")).toBeVisible();
	await example.selectOption("filter");
	await expect(total).toContainText("757");
	expect(await stored()).toBe(saved);
	await p.reload();
	await example.selectOption("filter");
	await expect(total).toContainText("757");
});

test("structured edits protect newer local work and keep theme at the right edge", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByLabel("Example", { exact: true }).selectOption("structured");
	for (const width of [390, 1280]) {
		await page.setViewportSize({ width, height: 780 });
		const edge = await page
			.locator(".theme-control")
			.evaluate(
				(el) =>
					(el.parentElement?.getBoundingClientRect().right ?? 0) -
					el.getBoundingClientRect().right,
			);
		expect(Math.abs(edge)).toBeLessThan(1);
	}
	await page.evaluate(() =>
		localStorage.setItem("studio.structured", "newer work"),
	);
	for (const name of ["Add source", "Table", "Add"])
		await page.getByRole("button", { name, exact: true }).click();
	await expect(page.getByRole("alert")).toContainText("Graph not saved");
	expect(
		await page.evaluate(() => localStorage.getItem("studio.structured")),
	).toBe("newer work");
});

test("only a confirmed replacement recovers an unreadable saved graph", async ({
	page: p,
}) => {
	await p.goto("/");
	const select = () =>
		p.getByLabel("Example", { exact: true }).selectOption("structured");
	const stored = () =>
		p.evaluate(() => localStorage.getItem("studio.structured"));
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	await p.evaluate(() => localStorage.setItem("studio.structured", "broken"));
	await p.reload();
	await select();
	await expect(p.getByRole("alert")).toContainText("Could not restore");
	for (const name of ["Add source", "Table", "Add"]) await b(name).click();
	await expect(b("Rename table")).toBeVisible();
	expect(await stored()).toBe("broken");
	await p.getByLabel("Graph file").setInputFiles({
		name: "graph.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify({
				format: "structured-1",
				graphId: "recovery",
				revision: 0,
				next: 1,
				items: [],
			}),
		),
	});
	await expect(b("Replace graph")).toBeVisible();
	expect(await stored()).toBe("broken");
	await b("Replace graph").click();
	await expect.poll(stored).toContain("recovery");
	for (const name of ["Add source", "Number", "Add"]) await b(name).click();
	await expect.poll(stored).toContain("number");
	await p.reload();
	await select();
	await expect(b("Rename number")).toBeVisible();
});
test("a rejected inline rename can be corrected without competing graph actions", async ({
	page: p,
}) => {
	await p.goto("/");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	for (const name of [
		"Add source",
		"Table",
		"Add",
		"Add step from table",
		"Filter · from table",
		"Add",
		"Rename filter",
	])
		await b(name).click();
	const field = p.getByLabel("Name", { exact: true });
	await field.fill("table");
	await field.press("Enter");
	await expect(p.getByRole("alert")).toBeVisible();
	for (const name of [
		"Actions for table",
		"minimum · Unbound",
		"Insert before filter",
		"Add step from table",
		"Undo",
		"Add source",
	])
		await expect(b(name)).toBeDisabled();
	await field.fill("recent");
	await field.press("Enter");
	await expect(b("Rename recent")).toBeVisible();
	await expect(b("Actions for table")).toBeEnabled();
});

test("queued structured writes protect reload until saved", async ({
	page: p,
}) => {
	await p.goto("/");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	const canLeave = () =>
		p.evaluate(() =>
			window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
		);
	await p.evaluate(
		() =>
			new Promise<void>((held) => {
				void navigator.locks.request(
					"studio.structured",
					() =>
						new Promise<void>((release) => {
							window.addEventListener("release-write", () => release(), {
								once: true,
							});
							held();
						}),
				);
			}),
	);
	expect(await canLeave()).toBe(true);
	for (const name of ["Add source", "Table", "Add"])
		await p.getByRole("button", { name, exact: true }).click();
	await expect(
		p.getByRole("button", { name: "Rename table", exact: true }),
	).toBeVisible();
	expect(await canLeave()).toBe(false);
	await p.evaluate(() => window.dispatchEvent(new Event("release-write")));
	await expect.poll(canLeave).toBe(true);
	await p.reload();
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	await expect(
		p.getByRole("button", { name: "Rename table", exact: true }),
	).toBeVisible();
});
test("recovered storage is checked again when confirming a replacement", async ({
	page: p,
}) => {
	await p.addInitScript(() => {
		const read = Storage.prototype.getItem;
		let fail = true;
		Storage.prototype.getItem = function (key) {
			if (key === "studio.structured" && fail) {
				fail = false;
				throw Error("offline");
			}
			return read.call(this, key);
		};
	});
	await p.goto("/");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	await expect(p.getByRole("alert")).toContainText(
		"Local storage is unavailable",
	);
	const file = {
		name: "graph.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify({
				format: "structured-1",
				graphId: "recovered",
				revision: 0,
				next: 1,
				items: [],
			}),
		),
	};
	await p.getByLabel("Graph file").setInputFiles(file);
	await expect(p.getByRole("button", { name: "Replace graph" })).toBeVisible();
	await p.evaluate(() => localStorage.setItem("studio.structured", "newer"));
	await p.getByRole("button", { name: "Replace graph" }).click();
	await expect(p.getByRole("alert")).toContainText("Graph not saved");
	expect(
		await p.evaluate(() => localStorage.getItem("studio.structured")),
	).toBe("newer");
	await p.getByLabel("Graph file").setInputFiles(file);
	await expect(p.getByRole("dialog")).toContainText(
		"overwrite that saved copy",
	);
	await p.getByRole("button", { name: "Replace graph" }).click();
	await expect
		.poll(() => p.evaluate(() => localStorage.getItem("studio.structured")))
		.toContain("recovered");
});
test("connection discovery explains exhausted revisions on click and drag", async ({
	page: p,
}) => {
	await p.goto("/");
	await p.getByLabel("Example", { exact: true }).selectOption("structured");
	await p.getByLabel("Graph file").setInputFiles({
		name: "graph.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify({
				format: "structured-1",
				graphId: "limit",
				revision: Number.MAX_SAFE_INTEGER,
				next: 3,
				items: [
					{ id: "n1", name: "table", operation: "table", values: [] },
					{
						id: "n2",
						name: "filter",
						operation: "filter",
						values: ["n1", null],
					},
				],
			}),
		),
	});
	await p.getByRole("button", { name: "Replace graph" }).click();
	for (const name of ["Add source", "Add step from table"]) {
		await p.getByRole("button", { name, exact: true }).click();
		await expect(p.getByRole("dialog").getByRole("alert")).toContainText(
			"Revision limit reached",
		);
		await p.keyboard.press("Escape");
	}
	const output = p.getByRole("button", { name: /Move table connection/ });
	await output.click();
	await expect(p.getByRole("alert")).toContainText("Revision limit reached");
	await p.keyboard.press("Escape");
	await output.dragTo(p.getByRole("button", { name: "Rename filter" }));
	await expect(p.getByRole("alert")).toContainText("Revision limit reached");
});
