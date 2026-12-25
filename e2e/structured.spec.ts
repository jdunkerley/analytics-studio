import { expect, test } from "@playwright/test";
import {
	chooseFile,
	editAction,
	exportProject,
	openExample,
	projectFile,
	replaceProject,
} from "./menus";

test("edit and reopen a structured graph without Code or execution", async ({
	page: p,
}) => {
	test.setTimeout(45000);

	const queries: string[] = [];
	p.on("request", (r) => {
		if (r.url().includes("duckdb")) queries.push(r.url());
	});
	await p.goto("/");
	await openExample(p, "structured");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const card = (name: string) => p.getByRole("article", { name, exact: true });

	const click = async (name: string) => b(name).click();
	const add = async (name: string, from?: string) => {
		if (from) await b("Add step from " + from).press("Enter");
		else await b("Add source").press("Enter");
		await b(from ? name + " · from " + from : name).press("Enter");

		await expect(p.getByRole("dialog")).toHaveCount(0);
	};
	await expect(p.getByText("Start a workflow")).toBeVisible();
	await expect(
		p.getByText("Structured graph", { exact: true }).filter({ visible: true }),
	).toHaveCount(1);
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
	for (const name of ["Code", "Logs"]) await expect(b(name)).toHaveCount(0);
	await expect(p.getByRole("table")).toHaveCount(0);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/structured.png" });
	await click("right · table2");
	await click("Swap inputs");
	await click("join.table");
	await expect(card("join").getByText("right · filter")).toBeVisible();
	await editAction(p, "Undo");
	await expect(card("join").getByText("right · table2")).toBeVisible();
	const value = card("number").getByRole("spinbutton", {
		name: "value",
		exact: true,
	});
	await expect(value).toHaveValue("0");
	await expect(b("Change value for number")).toHaveCount(0);
	await expect(b("Remove value")).toHaveCount(0);
	await value.fill("42");
	await value.press("Escape");
	await expect(value).toHaveValue("0");
	await value.fill("");
	await value.press("Enter");
	await expect(card("number").getByRole("alert")).toContainText(
		"Enter a valid value",
	);
	await value.fill("12");
	await value.press("Enter");
	await expect(value).toHaveValue("12");
	await click("Actions for table");
	await expect(b("Delete")).toBeEnabled();
	await expect(b("Bypass")).toBeDisabled();
	await expect(b("Bypass")).toHaveAccessibleDescription(
		"Only a filter can be bypassed or moved.",
	);
	await p.keyboard.press("Escape");
	await expect(b("Actions for table")).toBeFocused();
	const path = await exportProject(p);
	await click("minimum · number");
	await expect(b("Clear input")).toHaveCount(0);
	await expect(b("Set value")).toHaveCount(0);
	await p.keyboard.press("Escape");
	await click("Remove minimum");
	await expect(b("minimum · Unbound")).toBeVisible();
	const storedGraph = () =>
		p.evaluate(() => localStorage.getItem("studio.structured"));
	await expect.poll(storedGraph).toContain('"revision":11');
	await editAction(p, "Undo");
	await expect.poll(storedGraph).toContain('"revision":12');
	await expect(b("minimum · number")).toBeVisible();
	await editAction(p, "Redo");
	await expect.poll(storedGraph).toContain('"revision":13');
	await click("Actions for filter");
	await expect(b("join.table")).toHaveAccessibleDescription(
		"Already connected.",
	);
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
	await chooseFile(p, projectFile("{}"));
	const dialog = p.getByRole("dialog", { name: "Open Project" });
	await expect(dialog.getByRole("alert")).toHaveText(
		"Invalid graph file. Your graph is unchanged.",
	);
	await dialog.getByLabel("Workflow file").setInputFiles(path);
	await expect(dialog.getByRole("alert")).toHaveCount(0);
	await expect(dialog).toContainText("clears its undo history");
	await expect(card("filter")).toHaveCount(0);
	await click("Open workflow");
	await expect(p.getByLabel("File", { exact: true })).toBeFocused();
	await expect(card("filter")).toHaveAttribute("data-node", "n2");
	await expect(b("minimum · number")).toBeVisible();
	await expect(p.locator('[data-history="undo"]')).toBeDisabled();
	await click("right · table2");
	await click("Insert step");
	await click("Filter");
	await expect(p.getByRole("dialog")).toHaveCount(0);
	await expect(b("Add argument to filter2")).toBeVisible();
	await expect(card("filter2")).toBeVisible();
	await click("right · filter2");
	await click("Insert step");
	await click("Join");
	await expect(p.getByRole("dialog")).toHaveCount(0);
	await expect(b("Add argument to join2")).toBeVisible();
	await expect(card("join").getByText("right · join2")).toBeVisible();
	await expect(card("join2").getByText("table · filter2")).toBeVisible();
	await editAction(p, "Undo");
	await expect(b("right · filter2")).toBeVisible();
	await click("Rename filter2");
	await p.getByLabel("Name", { exact: true }).fill("clean");
	await p.keyboard.press("Enter");
	await expect(card("clean")).toBeVisible();
	await openExample(p, "original");
	await openExample(p, "structured");
	await expect(card("clean")).toBeVisible();
	await p.reload();
	await openExample(p, "structured");
	await expect(card("clean")).toBeVisible();
	await expect(b("Save graph")).toHaveCount(0);
	await expect(p.getByText("+ Step", { exact: true })).toHaveCount(0);
	expect(queries).toEqual([]);
});

test("structured edits and file replacement preserve the edited Bike project", async ({
	page: p,
}) => {
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const total = p.getByRole("article", { name: "total", exact: true });
	const stored = () => p.evaluate(() => localStorage.getItem("studio.current"));
	await p.goto("/");
	await openExample(p, "filter");
	await expect(total).toContainText("596", { timeout: 15000 });
	await b("Actions for minimum").click();
	await b("Show in Code").click();
	await p.keyboard.insertText("160");
	await expect(total).toContainText("757");
	await expect.poll(stored).toContain("160");
	const saved = await stored();
	await openExample(p, "structured");
	const path = await exportProject(p);
	await b("Add source").click();
	await b("Table").click();

	await expect(b("Actions for table")).toBeVisible();
	await replaceProject(p, path);
	await expect(p.getByText("Start a workflow")).toBeVisible();
	await openExample(p, "filter");
	await expect(total).toContainText("757");
	expect(await stored()).toBe(saved);
	await p.reload();
	await openExample(p, "filter");
	await expect(total).toContainText("757", { timeout: 15000 });
});

test("structured edits protect newer local work and keep theme at the right edge", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "structured");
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
	for (const name of ["Add source", "Table"])
		await page.getByRole("button", { name, exact: true }).click();
	await expect(page.getByRole("alert")).toHaveText(
		"Project changed in another tab. Export your copy before reloading.",
	);
	expect(
		await page.evaluate(() => localStorage.getItem("studio.structured")),
	).toBe("newer work");
});

test("only a confirmed replacement recovers an unreadable saved graph", async ({
	page: p,
}) => {
	await p.goto("/");
	const select = () => openExample(p, "structured");
	const stored = () =>
		p.evaluate(() => localStorage.getItem("studio.structured"));
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	await p.evaluate(() => localStorage.setItem("studio.structured", "broken"));
	await p.reload();
	await select();
	await expect(p.getByRole("alert")).toContainText("Could not restore");
	for (const name of ["Add source", "Table"]) await b(name).click();
	await expect(b("Rename table")).toBeVisible();
	expect(await stored()).toBe("broken");
	await chooseFile(
		p,
		projectFile(
			JSON.stringify({
				format: "structured-1",
				graphId: "recovery",
				revision: 0,
				next: 1,
				items: [],
			}),
		),
	);
	await expect(b("Open workflow")).toBeVisible();
	expect(await stored()).toBe("broken");
	await b("Open workflow").click();
	await expect.poll(stored).toContain("recovery");
	for (const name of ["Add source", "Number"]) await b(name).click();
	await expect.poll(stored).toContain("number");
	await p.reload();
	await select();
	await expect(b("Rename number")).toBeVisible();
});
test("a rejected inline rename can be corrected without competing graph actions", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "structured");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	for (const name of [
		"Add source",
		"Table",

		"Add step from table",
		"Filter · from table",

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
		"Insert between table and filter",
		"Add step from table",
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
	await openExample(p, "structured");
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
	for (const name of ["Add source", "Table"])
		await p.getByRole("button", { name, exact: true }).click();
	await expect(
		p.getByRole("button", { name: "Rename table", exact: true }),
	).toBeVisible();
	expect(await canLeave()).toBe(false);
	await p.evaluate(() => window.dispatchEvent(new Event("release-write")));
	await expect.poll(canLeave).toBe(true);
	await p.reload();
	await openExample(p, "structured");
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
	await openExample(p, "structured");
	await expect(p.getByRole("alert")).toContainText(
		"Local storage is unavailable",
	);
	const file = projectFile(
		JSON.stringify({
			format: "structured-1",
			graphId: "recovered",
			revision: 0,
			next: 1,
			items: [],
		}),
	);
	await chooseFile(p, file);
	const agree = p.getByRole("button", { name: "Open workflow" });
	await expect(agree).toBeVisible();
	await p.evaluate(() => localStorage.setItem("studio.structured", "newer"));
	await agree.click();
	await expect(p.getByRole("alert")).toContainText(
		"Project changed in another tab.",
	);
	expect(
		await p.evaluate(() => localStorage.getItem("studio.structured")),
	).toBe("newer");
	await chooseFile(p, file);
	await expect(p.getByRole("dialog")).toContainText(
		"Replacing the project here overwrites it.",
	);
	await agree.click();
	await expect
		.poll(() => p.evaluate(() => localStorage.getItem("studio.structured")))
		.toContain("recovered");
});
test("connection discovery explains exhausted revisions on click and drag", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "structured");
	await replaceProject(
		p,
		projectFile(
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
	);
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

test("first activation reads the latest graph and later switches preserve undo", async ({
	page,
	context,
}) => {
	const other = await context.newPage();
	await page.goto("/");
	await other.goto("/");
	const example = other.getByLabel("File", { exact: true });
	await expect(example).toBeVisible();
	await openExample(page, "structured");
	for (const name of ["Add source", "Table"])
		await page.getByRole("button", { name, exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem("studio.structured")))
		.toContain("table");
	await openExample(other, "structured");
	const b = (name: string) => other.getByRole("button", { name, exact: true });
	await expect(b("Rename table")).toBeVisible();
	for (const name of ["Add source", "Number"]) await b(name).click();
	await expect(b("Rename number")).toBeVisible();
	await openExample(other, "original");
	await openExample(other, "structured");
	await editAction(other, "Undo");
	await expect(b("Rename number")).toHaveCount(0);
	await expect(b("Rename table")).toBeVisible();
	await expect(
		other.getByRole("region", { name: "Workflow", exact: true }),
	).toHaveCount(1);
});

test("shared selection deletes by key and icon, preserves gaps and supports undo", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "structured");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const card = (name: string) => p.getByRole("article", { name, exact: true });
	await b("Add source").click();
	await b("Table").click();

	await b("Add step from table").click();
	await b("Filter · from table").click();

	await card("table").click({ position: { x: 10, y: 12 } });
	await expect(b("Delete table")).toBeVisible();
	await p.keyboard.press("Delete");
	await expect(b("table · Missing")).toBeVisible();
	await editAction(p, "Undo");
	await editAction(p, "Redo");
	await b("Add source").click();
	await b("Table").click();

	await b("Add step from table").click();
	await b("Connect table to an input…").click();
	await b("Connect · filter.table").click();
	await expect(b("table · table")).toBeVisible();
	await card("filter").focus();
	await b("Delete filter").click();
	await expect(card("filter")).toHaveCount(0);
	await editAction(p, "Undo");
	await expect(card("filter")).toBeVisible();
	await openExample(p, "filter");
	await expect(card("busy")).toBeVisible();
	await card("minimum").focus();
	await b("Delete minimum").click();
	await expect(card("minimum")).toHaveCount(0);
	await expect(card("busy")).toContainText("200");
	await card("stations").focus();
	await p.keyboard.press("Delete");
	await expect(card("busy")).toContainText("Missing table");
	await expect(card("total")).toContainText("Missing upstream input");
	await editAction(p, "Undo");
	await expect(card("stations")).toBeVisible();
	await card("busy").focus();
	await p.keyboard.press("Delete");
	await expect(card("total")).toContainText("Missing table");
	await editAction(p, "Undo");
	await expect(card("busy")).toBeVisible();
});

test("read-only Edit never exposes the hidden project's undo", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "filter");
	const card = p.getByRole("article", { name: "minimum", exact: true });
	await card.focus();
	await p.keyboard.press("Delete");
	await expect(card).toHaveCount(0);
	await openExample(p, "original");
	await p.getByLabel("Edit", { exact: true }).click();
	await expect(
		p.getByText("Read-only workflow", { exact: true }),
	).toBeVisible();
	await expect(p.locator("[data-history]")).toHaveCount(0);
	await p.keyboard.press("Escape");
	await openExample(p, "filter");
	await editAction(p, "Undo");
	await expect(card).toBeVisible();
});

test("adding a source cannot steal focus from the next keyboard activation", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "structured");
	const source = page.getByRole("button", { name: "Add source", exact: true });
	for (let index = 0; index < 2; index++) {
		await source.press("Enter");
		const add = page.getByRole("button", { name: "Table", exact: true });
		if (index === 0) {
			await add.click();
			await expect(
				page.getByRole("article", { name: "table", exact: true }),
			).toBeFocused();
			continue;
		}
		// Put keyboard focus on the surviving trigger before the next paint.
		await add.evaluate(async (button) => {
			if (!(button instanceof HTMLButtonElement))
				throw Error("Expected Add button");
			const next = window.requestAnimationFrame.bind(window);
			const callbacks: FrameRequestCallback[] = [];
			window.requestAnimationFrame = (callback) => callbacks.push(callback);
			try {
				await new Promise<void>((resolve) => {
					const observer = new MutationObserver(() => {
						if (
							!document.querySelector('[data-node][aria-label="table2"]') ||
							button.closest("dialog")?.open
						)
							return;
						observer.disconnect();
						resolve();
					});
					observer.observe(document.body, {
						subtree: true,
						childList: true,
						attributes: true,
					});
					button.click();
				});
				document
					.querySelector<HTMLButtonElement>(
						'.canvas button[aria-label="Add source"]',
					)
					?.focus();
			} finally {
				window.requestAnimationFrame = next;
				for (const callback of callbacks) callback(performance.now());
			}
		});
	}
	await expect(source).toBeFocused({ timeout: 1000 });
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("button", { name: "Number", exact: true }),
	).toBeVisible();
});

test("protects an unsubmitted structured rename from reload", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "structured");
	const canLeave = () =>
		p.evaluate(() =>
			window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
		);
	for (const name of ["Add source", "Table", "Rename table"])
		await p.getByRole("button", { name, exact: true }).click();
	await p.getByLabel("Name", { exact: true }).fill("draft");
	await p.evaluate(() =>
		navigator.locks.request("studio.structured", () => {}),
	);
	expect(await canLeave()).toBe(false);
	await p.keyboard.press("Escape");
	await expect(p.getByRole("button", { name: "Rename table" })).toBeVisible();
	expect(await canLeave()).toBe(true);
});

test("rejects oversized graphs before reading the file", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "structured");
	await p.getByLabel("File", { exact: true }).click();
	await p.getByRole("button", { name: "Open Project", exact: true }).click();
	const dialog = p.getByRole("dialog", { name: "Open Project" });
	const input = dialog.getByLabel("Workflow file");
	await input.evaluate((element) => {
		const file = new File(["{}"], "too-big.json");
		Object.defineProperty(file, "size", { value: 2 ** 30 });
		for (const read of ["text", "arrayBuffer", "stream"])
			Object.defineProperty(file, read, {
				value: () => {
					throw Error("Unexpected read");
				},
			});
		Object.defineProperty(element, "files", { value: [file] });
		element.dispatchEvent(new Event("change", { bubbles: true }));
	});
	await expect(dialog.getByRole("alert")).toHaveText(
		"Project file too large. Your project is unchanged.",
	);
	await expect(
		dialog.getByRole("button", { name: "Open workflow" }),
	).toHaveCount(0);
});

test("adds and removes an optional minimum on the filter card", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "structured");
	const b = (name: string) => page.getByRole("button", { name, exact: true });
	for (const name of [
		"Add source",
		"Table",
		"Add step from table",
		"Filter · from table",
		"Add argument to filter",
		"minimum",
	])
		await b(name).click();
	const widget = page.getByRole("spinbutton", { name: "minimum" });
	await expect(widget).toBeFocused();
	await widget.fill("0");
	await widget.press("Enter");
	await b("minimum · 0").click();
	const dialog = page.getByRole("dialog", { name: "Graph actions" });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
	await expect(b("Clear input")).toHaveCount(0);
	await expect(dialog.getByText("Connect from")).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(widget).toHaveValue("0");
	await widget.fill("1e-7");
	await widget.press("Enter");
	await expect(b("minimum · 1e-7")).toBeVisible();
	await editAction(page, "Undo");
	await expect(widget).toHaveValue("0");
	await editAction(page, "Redo");
	await expect(widget).toHaveValue("1e-7");
	await b("Remove minimum").click();
	await expect(b("minimum · Unbound")).toBeVisible();
	await expect(widget).toHaveCount(0);
	await b("minimum · Unbound").click();
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
	await expect(
		dialog.getByText("Use + on the card to add minimum."),
	).toBeVisible();
});

test("edits connected Filter and Join arguments in place", async ({ page }) => {
	await page.goto("/");
	await openExample(page, "structured");
	const b = (name: string) => page.getByRole("button", { name, exact: true });
	for (const name of [
		"Add source",
		"Number",
		"Add source",
		"Table",
		"Add step from table",
		"Filter · from table",
		"Add argument to filter",
		"minimum",
	])
		await b(name).click();
	const choice = (name: string) =>
		page.getByRole("combobox", { name, exact: true });
	await expect(choice("minimum")).toBeFocused();
	const unbound = page.getByRole("spinbutton", { name: /minimum/ });
	await unbound.fill("-0");
	await unbound.press("Enter");
	await expect(unbound).toBeFocused();
	await unbound.press("Escape");
	await expect(b("Add argument to filter")).toBeFocused();
	await expect(unbound).toHaveCount(0);
	await b("Add argument to filter").click();
	await b("minimum").click();
	await choice("minimum").selectOption("From number");
	await expect(b("minimum · number")).toBeVisible();
	await choice("minimum").selectOption("");
	const value = page.getByRole("spinbutton", { name: /minimum/ });
	await choice("minimum").press("Escape");
	await expect.soft(choice("minimum")).toHaveValue("From number");
	await choice("minimum").selectOption("");
	await value.fill("-0");
	await value.press("Enter");
	await expect(value).toBeFocused();
	await value.press("Escape");
	await expect(choice("minimum")).toHaveValue("From number");
	await expect(value).toHaveCount(0);
	await choice("minimum").selectOption("");
	await value.fill("0");
	await value.press("Enter");
	await expect(b("minimum · 0")).toBeVisible();
	await editAction(page, "Undo");
	await expect(choice("minimum")).toHaveValue("From number");
	for (const name of [
		"Add step from filter",
		"Join · from filter",
		"Add argument to join",
		"right",
	])
		await b(name).click();
	await expect(choice("right")).toBeFocused();
	await choice("right").selectOption("table");
	await expect(b("right · table")).toBeVisible();
	await expect(choice("right").locator('option[value=""]')).toBeDisabled();
	await b("Remove right").click();
	await expect(b("right · Unbound")).toBeVisible();
	await editAction(page, "Undo");
	await expect(choice("right")).toHaveValue("table");
	await editAction(page, "Redo");
	await expect(b("Add argument to join")).toBeVisible();
});

test("retains exact feed names on imported Structured cards", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "structured");
	const items = [
		["table", "raw sales", []],
		["table", "raw  sales", []],
		["number", "min value", [1]],
		["number", "min  value", [2]],
		["table", "new\nline", []],
		["number", "line\nbreak", [3]],
		["filter", "filtered", ["n1", "n6"]],
		["join", "joined", ["n7", "n5"]],
		["table", "raw␠␠sales", []],
		["table", "Connect an output", []],
		["table", "raw\u00a0sales", []],
		["table", "raw\\u{A0}sales", []],
		["table", "raw\u200bsales", []],
	].map(([operation, name, values], i) => ({
		operation,
		name,
		values,
		id: "n" + (i + 1),
	}));
	await replaceProject(
		page,
		projectFile(
			JSON.stringify({
				format: "structured-1",
				graphId: "names",
				next: items.length + 1,
				revision: 0,
				items,
			}),
		),
	);
	const b = (name: string) => page.getByRole("button", { name, exact: true });
	const feed = (name: string) =>
		page.getByRole("combobox", { name, exact: true });
	await expect(feed("right")).toHaveValue("new\nline");
	await expect(feed("minimum")).toHaveValue("From line\nbreak");
	await expect(feed("right").locator("option")).toHaveCount(2);
	await feed("right").click();
	const options = feed("right").locator("option");
	await expect(options).toHaveCount(10);
	const labels = await options.allTextContents();
	expect(labels).toContain("raw sales");
	expect(labels).toContain("raw\\u{A0}sales");
	expect(labels).toContain("raw\\\\u{A0}sales");
	expect(labels).toContain("raw\\u{200B}sales");
	expect(labels).toContain("raw␠␠sales");
	expect(labels).toContain("raw\\␠\\␠sales");
	expect(new Set(labels).size).toBe(labels.length);
	await page.keyboard.press("Escape");
	await feed("right").selectOption({ index: 2 });
	await feed("minimum").focus();
	await expect(feed("right").locator("option")).toHaveCount(2);
	await feed("minimum").selectOption({ index: 2 });
	const saved = () =>
		page.evaluate(() =>
			JSON.parse(localStorage.getItem("studio.structured") ?? "{}")
				.items?.slice(6, 8)
				.map((item: { values: string[] }) => item.values[1]),
		);
	await expect.poll(saved).toEqual(["n4", "n2"]);
	await b("right · raw sales").click();
	await expect(page.getByText("Connect from", { exact: true })).toHaveCount(0);
	await expect(b("Swap inputs")).toBeVisible();

	await page.keyboard.press("Escape");
	await b("Remove right").click();
	await b("Add argument to joined").click();
	await b("right").click();
	await expect(options).toHaveCount(10);
	const names = await options.allTextContents();
	expect(new Set(names).size).toBe(names.length);
	await feed("right").selectOption({ value: "Connect an output" });
	await expect.poll(saved).toEqual(["n4", "n10"]);
	for (const [name, id] of [
		["raw\u00a0sales", "n11"],
		["raw sales", "n1"],
	] as const) {
		await feed("right").focus();
		await feed("right").selectOption({ value: name });
		await expect.poll(saved).toEqual(["n4", id]);
	}
});

test("Escape cancels a rejected Number and blur commits through history", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "structured");
	const click = (name: string) =>
		p.getByRole("button", { name, exact: true }).click();
	await click("Add source");
	await click("Number");
	const card = p.getByRole("article", { name: "number", exact: true });
	const field = card.getByRole("spinbutton");
	await field.fill("-0");
	await field.press("Enter");
	await expect(card.getByRole("alert")).toBeVisible();
	await expect(field).toBeFocused();
	await p.keyboard.press("Escape");
	await expect(field).toHaveValue("0");
	await expect(p.locator('[data-history="redo"]')).toBeDisabled();
	await expect(card.getByRole("alert")).toHaveCount(0);
	await field.fill("25");
	await field.blur();
	await editAction(p, "Undo");
	await expect(field).toHaveValue("0");
	await field.fill("-0");
	await field.press("Enter");
	await expect(card.getByRole("alert")).toBeVisible();
	await p.keyboard.press("Escape");
	await expect(field).toHaveValue("0");
	await editAction(p, "Redo");
	await expect(field).toHaveValue("25");
});

test("a project that opens at once shows no frame that says it is opening", async ({
	page,
}) => {
	await page.goto("/");
	await expect(page.getByText("855", { exact: true })).toBeVisible();
	await page.evaluate(() => {
		const seen = { opening: false, frames: 0 };
		Object.assign(window, { openingFrames: seen });
		const probe = document.body.appendChild(document.createElement("div"));
		probe.style.cssText = "position:fixed;width:1px;height:1px";
		// It runs after layout and before paint, so it sees what each frame shows.
		new ResizeObserver(() => {
			seen.frames++;
			// Whatever it says. The status of Code and of a dialog are something else.
			const statuses = document.querySelectorAll<HTMLElement>(
				'main [role="status"]:not(.work-drawer *, dialog *)',
			);
			if (Array.from(statuses).some((s) => s.offsetParent)) seen.opening = true;
		}).observe(probe);
		const next = () => {
			probe.style.width = probe.style.width === "1px" ? "2px" : "1px";
			requestAnimationFrame(next);
		};
		next();
	});
	await openExample(page, "structured");
	await expect(page.getByText("Start a workflow")).toBeVisible();
	const seen = () =>
		page.evaluate(
			() =>
				(
					window as unknown as {
						openingFrames: { opening: boolean; frames: number };
					}
				).openingFrames,
		);
	const { frames, opening } = await seen();
	expect(frames).toBeGreaterThan(1);
	expect(opening).toBe(false);
	// A project that takes a while does show it, so the check above can fail.
	await openExample(page, "filter");
	await expect.poll(async () => (await seen()).opening).toBe(true);
});
