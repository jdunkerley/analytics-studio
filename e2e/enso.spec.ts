import { writeFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { editAction } from "./menus";

async function duringWrite(
	page: Page,
	action: string,
	start: () => Promise<void>,
	check: () => Promise<void>,
) {
	const path = "**/api/studio/" + action;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(
		path,
		async (route) => {
			await gate;
			await route.continue();
		},
		{ times: 1 },
	);
	try {
		await Promise.all([page.waitForRequest(path), start()]);
		await check();
	} finally {
		release();
	}
}
const editing =
	process.env.STUDIO_ENSO_EDIT === "1" &&
	!!process.env.ENSO_BIN &&
	!!process.env.ENSO_IDE_ROOT;
test("live editing keeps member links, source, previews and history together", async ({
	page,
}) => {
	test.skip(!editing, "Requires the opt-in Enso development server");
	test.setTimeout(300000);
	await withEnsoCleanup(page, editLiveProject);
});
async function withEnsoCleanup(page: Page, run: (page: Page) => Promise<void>) {
	let owned = false;
	page.on("request", (request) => {
		if (request.url().endsWith("/api/studio/open")) owned = true;
	});
	page.on("response", (response) => {
		if (!response.ok() && response.url().endsWith("/api/studio/open"))
			owned = false;
		if (response.ok() && response.url().endsWith("/api/studio/close"))
			owned = false;
	});
	let failed = false;
	async function cleanup() {
		if (owned && !page.isClosed()) {
			try {
				// Allow for both graceful and forced shutdown with a modal open.
				const [closed] = await Promise.all([
					page.waitForResponse("**/api/studio/close", { timeout: 20000 }),
					page.evaluate(() =>
						window.dispatchEvent(new PageTransitionEvent("pagehide")),
					),
				]);
				expect(closed.ok()).toBe(true);
			} catch (error) {
				if (!failed) throw error;
				console.warn(
					"Project cleanup also failed after the live editing failure.",
				);
			}
		}
	}
	try {
		await run(page);
	} catch (error) {
		failed = true;
		throw error;
	} finally {
		await cleanup();
	}
}
async function editLiveProject(page: Page) {
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const card = (name: string) =>
		page.getByRole("article", { name, exact: true });
	const warnings: string[] = [];
	page.on("dialog", async (d) => {
		warnings.push(d.message());
		if (warnings.length === 1) await d.dismiss();
		else await d.accept();
	});
	await page.goto("/");
	const switchTo = async (name: string) => {
		await page.getByLabel("File", { exact: true }).click();
		await button(name).click();
	};
	await switchTo("Enso tables");
	async function checkSwitchDuringWrite(
		action: string,
		start: () => Promise<void>,
		modal = false,
	) {
		await duringWrite(page, action, start, async () => {
			if (modal) {
				expect(
					await page.evaluate(
						() =>
							!window.dispatchEvent(
								new Event("beforeunload", { cancelable: true }),
							),
					),
				).toBe(true);
				return;
			}
			await switchTo("Bike trips");
			await expect(card("count")).toBeVisible();
		});
	}
	await expect(button("Rename trips")).toBeVisible({ timeout: 120000 });
	await button("Code").click();
	const initial = page.getByRole("textbox", { name: "Workflow source" });
	await initial.press("ControlOrMeta+End");
	await page.keyboard.insertText("\n# Code first");
	const enable = button("Enable live editing");
	await enable.click();
	await expect(page.getByText("Live editing paused")).toBeVisible();
	const consentWrite = page.waitForResponse((r) => r.url().endsWith("/commit"));
	await enable.click();
	await expect(enable).toBeHidden();
	expect(await (await consentWrite).json()).toMatchObject({
		status: "committed",
	});
	await expect(button("Rename trips")).toBeEnabled();
	await button("Code").click();
	await button("Rename trips").click();
	const name = page.getByLabel("Name", { exact: true });
	await name.fill("rides");
	await checkSwitchDuringWrite("commit", () => name.press("Enter"));
	await expect(button("Trace count self to rides")).toHaveAttribute(
		"data-receiver",
		"true",
		{ timeout: 40000 },
	);
	await expect(card("count")).toContainText("4");
	expect(warnings[0]).toContain("files and the network");
	await button("Add source").click();
	const dialog = page.getByRole("dialog");
	await button("Cancel").click();
	await expect(button("Add source")).toBeFocused();
	await button("Add source").click();
	await dialog.getByRole("searchbox").fill("Table.new");
	await dialog
		.getByRole("button", { name: /^Table\.new/ })
		.first()
		.click();
	const draft = page.getByLabel(/^Name for /);
	await draft.fill("sample");
	await draft.blur();
	const columns = card("sample").getByRole("textbox", { name: /columns/i });
	await columns.fill('[["Value", [10, 20, 30]]]');
	await checkSwitchDuringWrite("commit", () => columns.press("Enter"), true);
	await expect(card("sample").getByRole("table")).toContainText("30", {
		timeout: 40000,
	});
	await button("Change expression for sample").click();
	const sampleInput = page.getByLabel("Expression", { exact: true });
	await sampleInput.fill("7");
	await sampleInput.press("Tab");
	await expect(sampleInput).toBeEnabled();
	await sampleInput.focus();
	await sampleInput.press("Enter");
	await expect(card("sample").locator("p")).toHaveText("7", { timeout: 40000 });
	await checkSwitchDuringWrite("undo", () => editAction(page, "Undo"));
	await expect(card("sample").getByRole("table")).toContainText("30", {
		timeout: 40000,
	});
	for (const [from, method, to] of [
		["rides", "take", "first"],
		["first", "row_count", "size"],
	] as const) {
		await button("Add step from " + from).click();
		await dialog.getByRole("searchbox").fill(method);
		await button(method + " · from " + from).click();
		await button("Rename " + method).click({ timeout: 40000 });
		await name.fill(to);
		await name.press("Enter");
		await expect(button("Rename " + to)).toBeVisible({ timeout: 40000 });
		if (method === "take") {
			await button("Add argument to first").click();
			await button("range").click();
			const range = card(to).getByRole("textbox", { name: /range/i });
			await range.fill("2");
			await range.press("Enter");
			await expect(card(to).getByRole("table")).toContainText("East", {
				timeout: 40000,
			});
		}
		await expect(card(to)).toBeVisible({ timeout: 40000 });
	}
	await expect(card("size")).toContainText("2");
	await button("Change expression for first").click();
	const expression = page.getByLabel("Expression", { exact: true });
	await expression.fill("rides.take 3");
	await expression.press("Enter");
	await expect(card("size")).toContainText("3", { timeout: 40000 });
	await card("size").click();
	await button("Inspector").click();
	await expect(page.getByLabel("Inspector", { exact: true })).toContainText(
		"3",
	);
	await button("Code").click();
	const editor = page.getByRole("textbox", { name: "Workflow source" });
	const original = await editor.innerText();
	const source = "import Standard.Base.Data.Vector\n" + original;
	await editor.press("ControlOrMeta+a");
	const applied = page.waitForResponse((r) => r.url().endsWith("/commit"));
	await page.keyboard.insertText(source);
	const receipt = await applied;
	expect(receipt.status()).toBe(200);
	expect(await receipt.json()).toMatchObject({ status: "committed" });
	await expect(card("size")).toContainText("3");
	expect(source).toContain("rides.take 3");
	expect(source).not.toContain("#### METADATA");
	const inspector = page.getByLabel("Inspector", { exact: true });
	for (const n of ["2", "3"]) {
		await editor.press("ControlOrMeta+a");
		await page.keyboard.insertText(
			source.replace("rides.take 3", "rides.take " + n),
		);
		await expect(card("size")).toContainText(n, { timeout: 40000 });
		await expect(inspector).toContainText(n, { timeout: 40000 });
	}
	await button("Inspector").click();
	await editor.press("ControlOrMeta+a");
	await editor.evaluate((element, text) => {
		const data = new DataTransfer();
		data.setData("text/plain", text + ("\n# " + "x".repeat(125)).repeat(8192));
		element.dispatchEvent(
			new ClipboardEvent("paste", {
				bubbles: true,
				cancelable: true,
				clipboardData: data,
			}),
		);
	}, source);

	await expect(page.getByRole("alert")).toContainText("Edit too large");
	await editor.press("ControlOrMeta+a");
	await page.keyboard.insertText("main =");

	await expect(page.getByRole("alert")).toContainText("main block");
	await expect(editor).toContainText("main =");
	await editor.press("Escape");
	await expect(editor).toContainText("rides.take 3");
	await editor.press("ControlOrMeta+a");
	await page.keyboard.insertText(
		source
			.replace("rides.take 3", "rides.take 1")
			.replace("count + 0", "[0, 1, 2, 3, 4].at count"),
	);
	await expect(card("size")).toContainText("1", { timeout: 40000 });
	await page.screenshot({ path: test.info().outputPath("enso-code.png") });
	const confirmed = await editor.innerText();
	expect(confirmed).toContain(".at count");
	await editor.press("ControlOrMeta+a");
	await page.keyboard.insertText(
		confirmed.replace(
			"[0, 1, 2, 3, 4].at count",
			"count.studio_nonexistent_method",
		),
	);

	await expect(page.getByRole("alert")).toContainText(
		"previous source was restored",
		{ timeout: 45000 },
	);
	await editor.press("Escape");
	await expect(editor).toContainText(".at count");
	// The card remains a valid integer, but the unchanged result goes out of bounds.
	await button("Change expression for count").click();
	await expression.fill("9");
	await expression.press("Enter");
	await expect(card("count").getByRole("alert")).toContainText(
		"previous source was restored",
		{ timeout: 45000 },
	);
	await expect(expression).toHaveValue("9");
	await expression.press("Escape");
	await expect(card("count")).toContainText("4");
	// A rejected result must not consume a history entry.
	await editAction(page, "Undo");
	await expect(card("size")).toContainText("3", { timeout: 40000 });
	await editAction(page, "Redo");
	await expect(card("size")).toContainText("1", { timeout: 40000 });
	await switchTo("Bike trips");
	await switchTo("Enso tables");
	await expect(card("size")).toContainText("1", { timeout: 120000 });
	expect(
		warnings.filter((message) => message.includes("files and the network")),
	).toHaveLength(3);
	await expect(button("Trace count self to rides")).toBeVisible();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(button("Rename rides")).toBeVisible();
	await page.screenshot({ path: test.info().outputPath("enso-narrow.png") });
	await page.route("**/api/studio/commit", (route) => route.abort(), {
		times: 1,
	});
	await button("Rename rides").click();
	await name.fill("offline");
	await name.press("Enter");
	await expect(card("rides").getByRole("alert")).toContainText(
		"Connection lost",
	);
	await expect(name).toHaveValue("offline");
	await switchTo("Bike trips");
	await expect(card("rides")).toHaveCount(0);
	expect(warnings.at(-1)).toContain("unsaved card edit");
	await switchTo("Enso tables");
	await expect(button("Rename rides")).toBeVisible({ timeout: 120000 });
	// The server saves this edit, but its reply and the next reopen both fail.
	await page.route(
		"**/api/studio/commit",
		async (route) => {
			const reply = await route.fetch({ timeout: 45000 });
			expect(await reply.json()).toMatchObject({ status: "committed" });
			await route.abort();
		},
		{ times: 1 },
	);
	await button("Rename rides").click();
	await name.fill("recovered");
	await name.press("Enter");
	await expect(card("rides").getByRole("alert")).toContainText(
		"Connection lost",
		{ timeout: 45000 },
	);
	await switchTo("Bike trips");
	await page.route(
		"**/api/studio/open",
		(route) => route.fulfill({ status: 503, json: {} }),
		{ times: 1 },
	);
	await switchTo("Enso tables");
	const saved = page.getByRole("region", { name: "Last saved Code" });
	await expect(saved).toContainText("recovered =", { timeout: 40000 });
	await expect(saved).not.toContainText("METADATA");
	await button("Retry").click();
	await expect(button("Rename recovered")).toBeVisible({ timeout: 120000 });
}

test("live project opens in the shared Studio workspace", async ({ page }) => {
	test.skip(editing, "Tests the restricted preview");
	test.skip(
		!process.env.ENSO_BIN || !process.env.ENSO_IDE_ROOT,
		"Requires ENSO_BIN and ENSO_IDE_ROOT",
	);
	test.setTimeout(270000);
	await withEnsoCleanup(page, restrictedProject);
});
async function restrictedProject(page: Page) {
	await page.goto("/");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	await page.getByLabel("File", { exact: true }).click({ timeout: 5000 });
	const opened = page.waitForResponse(
		(r) => r.url().endsWith("/api/studio/open"),
		{ timeout: 120000 },
	);
	await button("Enso tables").click({ timeout: 3000 });
	const trips = page.getByRole("article", { name: "trips", exact: true });
	await expect(trips.or(page.getByRole("alert"))).toBeVisible({
		timeout: 120000,
	});
	const response = await opened;
	expect(response.status(), "Enso project startup").toBe(200);
	const initial = await response.json();
	expect(initial.graph.capabilities.history).toBe(true);
	const countCard = page.getByRole("article", { name: "count", exact: true });
	await expect(countCard.locator(".expression code")).toHaveText("row_count");
	const receiver = countCard.getByRole("button", {
		name: "Trace count self to trips",
	});
	await expect(receiver).toHaveAttribute("data-receiver", "true");
	await receiver.click();
	await expect(trips).toBeFocused();
	expect(initial.graph.capabilities.editSource).toBeFalsy();
	const headers = (await opened).request().headers();
	// Use a supported edit so only the restricted mode can reject it.
	const source = initial.snapshot.source.replace("count + 0", "count + 1");
	expect(source).not.toBe(initial.snapshot.source);
	const denied = await page.evaluate(
		async ({ headers, graph, source }) => {
			const response = await fetch("/api/studio/commit", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-Studio-Session": headers["x-studio-session"] ?? "",
					"X-Studio-Project": headers["x-studio-project"] ?? "",
				},
				body: JSON.stringify({
					graphId: graph.graphId,
					baseRevision: graph.revision,
					commands: [{ kind: "setSource", source }],
				}),
			});
			return response.json();
		},
		{ headers, graph: initial.graph, source },
	);
	expect(denied).toEqual({
		status: "rejected",
		message: "Choose one method and a receiver.",
	});
	await expect(trips.getByRole("table")).toContainText("North");
	await expect(
		page.getByRole("article", { name: "count", exact: true }),
	).toContainText("4");
	await expect(
		page.locator(".stream-graph:visible path[data-producer]"),
	).toHaveCount(1);
	await button("Inspector").click();
	await expect(page.getByLabel("Inspector", { exact: true })).toContainText(
		"4 rows",
	);
	const viewport = page.viewportSize();
	await page.setViewportSize({ width: 800, height: 844 });
	await button("Add step from trips").click();
	const desktop = page.getByRole("dialog");
	const strip = desktop.locator(".catalogue-groups");
	const previous = button("Previous categories"),
		next = button("Next categories");
	await expect(next).toBeEnabled();
	await expect(previous).toBeDisabled();
	await next.click();
	await expect(previous).toBeEnabled();
	await expect
		.poll(async () => {
			if (await next.isEnabled()) await next.press("Enter");
			return next.isDisabled();
		})
		.toBe(true);
	await expect(next).toBeFocused();
	await expect
		.poll(async () => {
			if (await previous.isEnabled()) await previous.click();
			return previous.isDisabled();
		})
		.toBe(true);
	await expect(previous).toBeDisabled();
	await button("Selections").click();
	await expect(button("Selections")).toBeInViewport({ ratio: 1 });
	expect(await strip.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(
		true,
	);
	await expect(desktop).toBeInViewport({ ratio: 1 });
	await button("get_row · from trips").focus();
	await button("Help for get_row").click();
	const help = page.locator(".component-help-popup");
	await expect(help).toContainText("Gets a row from the table.");
	await expect(help).toBeInViewport({ ratio: 1 });
	await page.keyboard.press("Escape");
	await expect(button("Help for get_row")).toBeFocused();
	const results = desktop.locator(".component-results");
	const chosen = desktop.locator(".component-row[data-selected=true]");
	await button("All").click();
	await button("row_count · from trips").focus();
	await results.evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	expect(await results.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	await button("Selections").click();
	await expect(chosen).toBeInViewport({ ratio: 1 });
	await button("take · from trips").focus();
	await results.evaluate((el) => {
		el.scrollTop = 0;
	});
	await desktop.getByRole("searchbox").fill("Standard.Table");
	await expect(chosen.locator(".component-choice")).toHaveText("take");
	await expect(chosen).toBeInViewport({ ratio: 1 });
	await results.evaluate((el) => {
		el.scrollTop = 0;
	});
	await desktop.getByRole("searchbox").fill("");
	await expect(chosen.locator(".component-choice")).toHaveText("take");
	await expect(chosen).toBeInViewport({ ratio: 1 });
	await desktop.getByRole("searchbox").fill("filter rows");
	await expect(desktop.locator(".component-choice").first()).toHaveText(
		"filter",
	);
	await page.keyboard.press("Escape");
	if (viewport) await page.setViewportSize(viewport);
	const edge = button("Add step from trips");
	await edge.scrollIntoViewIfNeeded();
	const rect = await edge.boundingBox();
	if (!rect) throw Error("Missing output");
	const x = rect.x + rect.width / 2,
		y = rect.y + rect.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 90, y + 38, { steps: 6 });
	await expect(page.locator(".connection-drag")).toBeVisible();
	await page.screenshot({ path: test.info().outputPath("enso-drag.png") });
	await page.mouse.up();
	const dialog = page.getByRole("dialog");
	await expect(button("Selections")).toBeVisible({ timeout: 10000 });
	await page.setViewportSize({ width: 844, height: 390 });
	await expect(dialog.locator(".component-choice").first()).toBeInViewport({
		ratio: 1,
	});
	await page.setViewportSize({ width: 390, height: 844 });
	await expect
		.poll(() =>
			dialog.evaluate(
				(el) =>
					el.getBoundingClientRect().right <= innerWidth &&
					el.scrollWidth <= el.clientWidth,
			),
		)
		.toBe(true);
	await expect(dialog.locator(".catalogue-search")).toBeInViewport({
		ratio: 1,
	});
	await button("Metadata").click();
	await button("row_count · from trips").focus();
	await expect(button("row_count · from trips")).toHaveText("row_count");
	await expect(button("take · from trips")).toHaveCount(0);
	await button("Help for row_count").click();
	await expect(help).toBeInViewport({ ratio: 1 });
	await page.keyboard.press("Escape");
	if (viewport) await page.setViewportSize(viewport);
	await button("Selections").click();
	await button("get_row · from trips").focus();
	await expect(button("take · from trips")).toBeVisible();
	await expect(button("Cancel")).toBeInViewport({ ratio: 1 });
	await page.screenshot({
		path: test.info().outputPath("enso-component-groups.png"),
	});
	const beforeHelp = await dialog.boundingBox();
	await button("Help for get_row").click();
	await expect(help).toBeVisible();
	expect(
		await page.locator("dialog.component-panel[open]").boundingBox(),
	).toEqual(beforeHelp);
	await page.screenshot({
		path: test.info().outputPath("enso-component-help.png"),
	});
	await page.keyboard.press("Escape");
	await dialog.getByRole("searchbox").fill("take", { timeout: 7000 });
	const take = button("take · from trips");
	await expect(take).toHaveText("take");
	await expect(take).toHaveAccessibleDescription(/Standard.Table.Table.take/);
	await page.keyboard.press("Escape");
	await expect(button("Add step from trips")).toBeFocused();
	await button("Add step from trips").click();
	await dialog.getByRole("searchbox").fill("take");
	await take.click();
	await expect(dialog).toHaveCount(0);
	const first = page.getByRole("article", { name: "take", exact: true });
	await expect(first.getByRole("table")).toContainText("North", {
		timeout: 40000,
	});
	await expect(first.getByRole("table")).not.toContainText("East");
	await button("Add argument to take").click();
	await button("range").click();
	const explicit = first.getByRole("spinbutton", { name: "range" });
	const guarded = () =>
		page.evaluate(
			() =>
				!window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
		);
	await explicit.press("-");
	expect(await guarded()).toBe(true);
	await explicit.press("Backspace");
	expect(await guarded()).toBe(false);
	await explicit.pressSequentially("1e");
	expect(
		await explicit.evaluate((el) => (el as HTMLInputElement).validity.badInput),
	).toBe(true);
	expect(await guarded()).toBe(true);
	await explicit.blur();
	expect(await guarded()).toBe(true);
	await explicit.press("Escape");
	expect(await guarded()).toBe(false);
	await button("Add argument to take").click();
	await button("range").click();
	await explicit.fill("2");
	await explicit.press("Enter");
	await expect(first.getByRole("table")).toContainText("East", {
		timeout: 40000,
	});
	await button("Add step from take").click({ timeout: 5000 });
	await dialog.getByRole("searchbox").fill("row_count");
	await button("row_count · from take").click({ timeout: 5000 });

	await expect(
		page.getByRole("article", { name: "row_count", exact: true }),
	).toContainText("2", { timeout: 40000 });
	const size = page.getByRole("article", { name: "row_count", exact: true });
	await expect(page.getByText("Read-only", { exact: true })).toHaveCount(0);
	const undo = page.waitForRequest("**/api/studio/undo");
	let releaseUndo!: () => void;
	const holdUndo = new Promise<void>((resolve) => {
		releaseUndo = resolve;
	});
	await page.route(
		"**/api/studio/undo",
		async (route) => {
			await holdUndo;
			await route.continue();
		},
		{ times: 1 },
	);
	await editAction(page, "Undo");
	await undo;
	await expect
		.soft(button("Add step from trips"))
		.toBeDisabled({ timeout: 1500 });
	releaseUndo();
	await expect(size).toHaveCount(0, { timeout: 30000 });
	await expect(first).toBeVisible();
	await editAction(page, "Redo");
	await expect(size).toContainText("2", { timeout: 30000 });
	await button("Add step from trips").click({ timeout: 5000 });
	await dialog.getByRole("searchbox").fill("take");
	await take.click();

	const defaultTake = page.getByRole("article", {
		name: "take2",
		exact: true,
	});
	await expect(defaultTake.getByRole("table")).toContainText("North", {
		timeout: 35000,
	});
	await expect(defaultTake.getByRole("table")).not.toContainText("East");
	await button("Add step from count").click({ timeout: 5000 });
	await expect(dialog.getByRole("searchbox")).toBeVisible();
	await expect(dialog.locator(".component-choice").first()).toBeVisible();
	await expect(
		dialog
			.locator(".component-row [hidden]")
			.filter({ hasText: "On Standard.Base.Data.Numbers.Integer" })
			.first(),
	).toBeAttached();
	await expect(button("take · from count")).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(dialog).not.toBeVisible();
	await button("Add step from count").click({ timeout: 5000 });
	await dialog.getByRole("searchbox").fill("sqrt");
	await expect(button("sqrt · from count")).toHaveCount(1);
	await expect(
		dialog
			.locator(".component-row [hidden]")
			.filter({ hasText: "On Standard.Base.Data.Numbers.Number" }),
	).toHaveCount(1);
	await page.keyboard.press("Escape");
	await page.getByLabel("File", { exact: true }).click({ timeout: 5000 });

	await button("Bike trips").click();
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
	await expect(
		page.getByRole("article", { name: "count", exact: true }),
	).toHaveCount(0);

	await page.getByLabel("File", { exact: true }).click();
	const [reopened] = await Promise.all([
		page.waitForResponse("**/api/studio/open", { timeout: 120000 }),
		button("Enso tables").click(),
	]);
	expect(reopened.status(), "Enso project reopen").toBe(200);
	await expect(trips).toBeVisible({ timeout: 10000 });
	await expect(size).toContainText("2", { timeout: 3500 });
	await expect(first.getByRole("table")).toContainText("North");
	await expect(defaultTake).toBeVisible();
	await page.getByLabel("Edit", { exact: true }).click();
	await expect(button("Undo")).toBeDisabled();
	await expect(button("Redo")).toBeDisabled();
	await page.getByLabel("Edit", { exact: true }).click();
	await button("Add step from trips").click();
	await dialog.getByRole("searchbox").fill("take");
	await page.route("**/api/studio/status", (route) => route.abort());
	await expect(button("Add step from trips")).toBeDisabled({
		timeout: 13000,
	});
	await page.keyboard.press("Escape");
	await expect.soft(dialog).not.toBeVisible({ timeout: 1500 });

	await expect(
		page.locator(".stream-graph:visible").locator(".."),
	).toBeVisible();
	await expect(
		page.locator('section[aria-label="Workflow"]:visible'),
	).toHaveAttribute("data-stale", "true");
	await expect(button("Add step from trips")).toBeDisabled();
}

test("live editing functions with feeds and optional arguments", async ({
	page,
}) => {
	test.skip(!editing);
	test.setTimeout(210000);
	await withEnsoCleanup(page, editLiveWires);
});
async function editLiveWires(page: Page) {
	page.on("dialog", (d) => d.accept());
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const dialog = page.getByRole("dialog");
	const card = (name: string) =>
		page.getByRole("article", { name, exact: true });
	const switchTo = async (name: string) => {
		await page.getByLabel("File", { exact: true }).click();
		await button(name).click();
	};
	await page.goto("/");
	await switchTo("Enso tables");
	async function choose(method: string) {
		await button("Add step from trips").click({ timeout: 120000 });
		await dialog.getByRole("searchbox").fill(method);
		await button(method + " · from trips").click();
		await expect(dialog).toHaveCount(0);
	}
	async function option(id: string, label: string) {
		await button("Add argument to " + id).click({ timeout: 40000 });
		await button(label).click();
	}
	await choose("zip");
	await expect(card("zip")).toContainText("Missing right");
	await expect(button("Trace zip self to trips")).toHaveAttribute(
		"data-receiver",
		"true",
	);
	await choose("drop");
	await expect(button("Add argument to count")).toHaveCount(0);
	await option("drop", "range");
	const range = card("drop").getByRole("textbox", { name: /range/i });
	await range.fill("1");
	await range.press("Enter");
	await expect(card("drop")).toContainText("drop 1", { timeout: 40000 });
	const right = card("zip").getByRole("combobox", {
		name: "right",
		exact: true,
	});
	await expect(right.locator("option", { hasText: "drop" })).toHaveCount(1);
	await button("Add step from count").dragTo(right);
	await expect(page.getByText("count cannot connect to right.")).toBeVisible();
	await expect(right).toHaveValue("");
	await button("Add step from drop").dragTo(right);
	await expect(card("zip").getByRole("table")).toContainText("Right Station", {
		timeout: 40000,
	});
	await option("zip", "right_prefix");
	const prefix = card("zip").getByRole("textbox", { name: /right_prefix/ });
	await expect(prefix).toBeFocused();
	await prefix.fill("Other ");
	await prefix.press("Enter");
	await expect(card("zip")).toContainText("Other Station", { timeout: 40000 });
	await expect(button("Trace zip right to drop")).toBeVisible();
	await expect(button("Trace zip self to trips")).toBeVisible();
	await button("Code").click();
	await expect(
		page.getByRole("textbox", { name: "Workflow source" }),
	).toContainText("trips.zip right=drop right_prefix=");
	await button("Code").click();
	await expect(
		card("zip").getByRole("combobox", { name: "right", exact: true }),
	).toHaveValue("drop");
	await option("zip", "keep_unmatched");
	// Enso declares this as Boolean | Report_Unmatched, so preserve the union choices.
	await card("zip")
		.getByRole("combobox", { name: /keep_unmatched/ })
		.selectOption("False");
	await expect(card("zip")).toContainText("keep_unmatched=False", {
		timeout: 40000,
	});
	await card("zip").scrollIntoViewIfNeeded();
	await page.screenshot({ path: test.info().outputPath("enso-arguments.png") });
	const zipLine = page.locator(".cm-line").filter({ hasText: "trips.zip" });
	await button("Code").click();
	let targetQueries = 0;
	page.on("request", (req) => {
		if (
			req.url().endsWith("/api/studio/discover") &&
			req.postDataJSON()?.context?.kind === "targets"
		)
			targetQueries++;
	});
	const beforeMove = await zipLine.innerText();
	expect(beforeMove).toContain("right=drop");
	await button("Code").click();
	await button("Add step from trips").dragTo(button("Trace zip right to drop"));
	const confirmMove = dialog.getByRole("button", {
		name: /Connect .*trips → zip.right/,
	});
	await expect(confirmMove).toBeVisible();
	expect(targetQueries).toBeGreaterThan(0);
	await page.screenshot({ path: test.info().outputPath("enso-move.png") });
	await expect(button("Trace zip right to drop")).toBeAttached();
	const request = page.waitForRequest("**/api/studio/commit");
	await confirmMove.click();
	expect((await request).postDataJSON().commands[0].kind).toBe("setInput");
	await expect(button("Trace zip right to trips")).toBeVisible({
		timeout: 40000,
	});
	await button("Code").click();
	await expect(zipLine).toHaveText(
		beforeMove.replace("right=drop", "right=trips"),
	);
	await button("Code").click();
	await editAction(page, "Undo");
	await expect(button("Trace zip right to drop")).toBeVisible({
		timeout: 40000,
	});
	await choose("zip");
	await expect(card("zip2")).toContainText("Missing right");
	const dot = button("Move trips connection to zip self");
	await expect(dot).toBeVisible();
	await dot.dragTo(button("Trace zip right to drop"));
	await expect(
		dialog.getByRole("button", { name: /Swap inputs.*zip.right/ }),
	).toBeVisible();
	await page.screenshot({ path: test.info().outputPath("enso-swap.png") });
	await page.keyboard.press("Escape");
	await dot.dragTo(button("Trace zip right to drop"));
	await dialog.getByRole("button", { name: /Swap inputs.*zip.right/ }).click();
	await expect(button("Trace zip right to trips")).toBeVisible({
		timeout: 40000,
	});
	await expect(button("Trace zip self to drop")).toBeVisible();
	const waiting = card("zip2").getByRole("combobox", {
		name: "right",
		exact: true,
	});
	await duringWrite(
		page,
		"undo",
		() => editAction(page, "Undo"),
		async () => {
			await expect(waiting).toBeDisabled();
			await expect(button("Discard zip2")).toBeDisabled();
			await card("zip2").press("Delete");
			await expect(card("zip2")).toContainText("Missing right");
			await expect(button("Delete zip2")).toHaveCount(0);
		},
	);
	await expect(waiting).toBeEnabled({ timeout: 40000 });
	await expect(button("Trace zip self to trips")).toBeVisible({
		timeout: 40000,
	});
	await expect(button("Trace zip right to drop")).toBeVisible();
	await expect(card("zip2")).toContainText("Missing right");
	await editAction(page, "Redo");
	await expect(button("Trace zip right to trips")).toBeVisible({
		timeout: 40000,
	});
	await expect(card("zip2")).toContainText("Missing right");
	await editAction(page, "Undo");
	await expect(button("Trace zip right to drop")).toBeVisible({
		timeout: 40000,
	});
	await editAction(page, "Undo");
	await expect(card("zip2")).toHaveCount(0);
	const beforeKeyboard = targetQueries;
	await dot.press("Enter");
	await expect.poll(() => targetQueries).toBeGreaterThan(beforeKeyboard);
	await expect(
		dialog.locator(".connection-option:enabled").first(),
	).toBeFocused();
	await expect(
		dialog.getByRole("button", { name: /Swap inputs.*zip.right/ }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(button("Trace zip right to trips")).toBeVisible({
		timeout: 40000,
	});
	await expect(button("Trace zip self to drop")).toBeVisible();
	await expect(card("zip")).toContainText("keep_unmatched=False");
	await expect(card("zip")).toContainText("Other Station");
	await editAction(page, "Undo");
	await expect(button("Trace zip self to trips")).toBeVisible({
		timeout: 40000,
	});
	await expect(button("Trace zip right to drop")).toBeVisible();
	await button("Add step from drop").click();
	await button("Connect drop to an input…").click();
	await dialog
		.getByRole("button", { name: /Connect .*drop → zip.self/ })
		.click();
	await expect(button("Trace zip self to drop")).toBeVisible({
		timeout: 40000,
	});
	await expect(button("Trace zip right to drop")).toBeVisible();
	await button("Code").click();
	await expect(
		page.getByRole("textbox", { name: "Workflow source" }),
	).toContainText("drop.zip right=drop");
	await button("Code").click();
	await editAction(page, "Undo");
	await expect(button("Trace zip self to trips")).toBeVisible({
		timeout: 40000,
	});
	await button("Remove right_prefix").click();
	await expect(card("zip")).toContainText("Right Station", { timeout: 40000 });
	await editAction(page, "Undo");
	await expect(card("zip")).toContainText("Other Station", { timeout: 40000 });
	await editAction(page, "Redo");
	await expect(card("zip")).toContainText("Right Station", { timeout: 40000 });
	await expect(card("zip").getByRole("row")).toHaveCount(4);
	await button("Rename drop").click();
	const name = page.getByLabel("Name", { exact: true });
	await name.fill("rest");
	await name.press("Enter");
	await expect(button("Trace zip right to rest")).toBeVisible({
		timeout: 40000,
	});
	await switchTo("Bike trips");
	await switchTo("Enso tables");
	await expect(button("Trace zip right to rest")).toBeVisible({
		timeout: 120000,
	});
	await switchTo("Bike trips");
}

test("browse public sources beyond imports without running an edit", async ({
	page,
}) => {
	test.skip(!editing, "Requires the Enso development server's source picker");
	test.setTimeout(150000);
	await withEnsoCleanup(page, browseSources);
});
async function browseSources(page: Page) {
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	await page.goto("/");
	await page.getByLabel("File", { exact: true }).click();
	await button("Enso tables").click();
	await button("Add source").click({ timeout: 80000 });
	const desktop = page.getByRole("dialog");
	const more = button("Show more results");
	const next = () =>
		page
			.waitForResponse(
				(r) =>
					r.url().endsWith("/discover") &&
					r.request().postDataJSON()?.search?.text === "Standard",
				{ timeout: 10000 },
			)
			.then((r) => {
				expect(r.status()).toBe(200);
				return r.json();
			});
	const first = next();
	await desktop.getByRole("searchbox").fill("Standard");
	const batch = await first;
	expect(batch.kind).toBe("components");
	expect(batch.components[0].unavailable).toMatch(/import/i);
	expect(batch.components.length).toBe(40);
	const second = next();
	await more.focus();
	await page.keyboard.press("Enter");
	const following = await second;
	expect(following.version).toBe(batch.version);
	expect(following.components.length).toBeGreaterThan(0);
	const row = desktop.locator(".component-choice:focus");
	await expect(row).toHaveText(following.components[0].label);
	await expect(
		desktop.locator(".component-row[data-selected=true] [hidden]"),
	).toContainText(following.components[0].qualifiedName);
	await desktop.locator(".component-row:focus-within .component-star").click();
	await desktop.getByRole("searchbox").fill("");
	await button("Favourites").click();
	await expect(desktop.locator(".component-choice")).toHaveText([
		following.components[0].label,
	]);
	await expect(
		desktop.locator(".component-row[data-selected=true] [hidden]"),
	).toContainText(following.components[0].qualifiedName);
	await page.keyboard.press("Escape");
	await page.getByLabel("File", { exact: true }).click();
	await button("Bike trips").click();
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
}

test("live editing uses exported module and type sources from Add source", async ({
	page,
}) => {
	test.skip(!editing);
	test.setTimeout(200000);
	await withEnsoCleanup(page, addExportedSources);
});
async function addExportedSources(page: Page) {
	page.on("dialog", (d) => d.accept());
	const file = test.info().outputPath("order sample.csv");
	await writeFile(file, "SKU,Units\n101,12\n102,4\n");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	await page.goto("/");
	await page.getByLabel("File", { exact: true }).click();
	await button("Enso tables").click();
	async function add(label: string, id: string) {
		await button("Add source").click({ timeout: 80000 });
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("searchbox").fill(label);
		await dialog.getByRole("button", { name: label, exact: true }).click();
		await expect(dialog).toHaveCount(0);
		const path = page
			.getByRole("article")
			.filter({ has: page.getByLabel(/^Name for /) })
			.getByRole("textbox", { name: "path", exact: true });
		await expect(path).toBeVisible();

		const name = page.getByLabel(/^Name for /);
		await name.fill(id);
		await name.blur();
		if (label === "Data.read") {
			await page
				.getByLabel("Choose CSV for path")
				.setInputFiles(file, { timeout: 5000 });
			return;
		}
		await path.fill(JSON.stringify(file.replaceAll("\\", "/")));
		await path.press("Enter");
	}
	await add("Data.read", "orders");
	const table = page
		.getByRole("article", { name: "orders", exact: true })
		.getByRole("table");
	await expect(table).toContainText("101", { timeout: 35000 });
	await expect(
		page.getByText("order sample.csv", { exact: true }),
	).toBeVisible();
	await editAction(page, "Undo");
	await expect(table).toHaveCount(0, { timeout: 35000 });
	await editAction(page, "Redo");
	await expect(table).toContainText("102", { timeout: 35000 });
	await button("Add step from orders").click();
	const picker = page.getByRole("dialog");
	await picker.getByRole("searchbox").fill("filter");
	await button("filter · from orders").click();
	const filterCard = page.getByRole("article", { name: "filter", exact: true });
	const column = filterCard.getByRole("combobox", {
		name: "column",
		exact: true,
	});
	await expect(column).toContainText("Units", { timeout: 15000 });
	await button("Add argument to filter").click({ timeout: 5000 });
	await button("filter").click({ timeout: 5000 });
	const condition = filterCard.getByLabel("filter condition", { exact: true });
	await condition.selectOption({ label: "Greater" }, { timeout: 8000 });
	await filterCard
		.getByLabel("filter than", { exact: true })
		.fill("10", { timeout: 4000 });
	await button("Apply filter").click({ timeout: 4000 });
	await column.selectOption({ label: "Units" }, { timeout: 5000 });
	const filtered = filterCard.getByRole("table");
	await expect(filtered).toContainText("101", { timeout: 35000 });
	await expect(
		filterCard.getByLabel("filter than", { exact: true }),
	).toHaveValue("10", { timeout: 12000 });
	await expect(filtered).not.toContainText("102");
	await expect(button("Load choices for filter")).toHaveCount(0, {
		timeout: 12000,
	});
	await expect(column).toHaveValue("'Units'", { timeout: 12000 });
	await column.focus();
	await column.selectOption({ label: "SKU" }, { timeout: 5000 });
	await expect(filtered).toContainText("102", { timeout: 35000 });
	await expect(column).toHaveValue("'SKU'", { timeout: 12000 });
	await expect(column).toBeFocused();
	await editAction(page, "Undo");
	await expect(filtered).not.toContainText("102", { timeout: 35000 });
	await editAction(page, "Undo");
	await expect(filterCard).toHaveCount(0, { timeout: 35000 });
	await add("File.new", "csv_file");
	await expect(
		page.getByRole("article", { name: "csv_file", exact: true }).locator("p"),
	).toContainText("order sample.csv", { timeout: 30000 });
	await expect(button("Add step from csv_file")).toBeEnabled({
		timeout: 30000,
	});
	await button("Add step from csv_file").click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("searchbox").fill("read");
	await button("read · from csv_file").click();
	await expect(
		page.getByRole("article", { name: "read", exact: true }).getByRole("table"),
	).toContainText("101", { timeout: 35000 });
	await page.getByLabel("File", { exact: true }).click();
	await button("Bike trips").click();
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
}

test("live editing retains CSV copies across replacement, history and reopen", async ({
	page,
}) => {
	test.skip(!editing);
	test.setTimeout(190000);
	await withEnsoCleanup(page, retainCsvCopies);
});
async function retainCsvCopies(page: Page) {
	page.on("dialog", (d) => d.accept());
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const open = async (name: string) => {
		await page.getByLabel("File", { exact: true }).click();
		await button(name).click();
	};
	await page.goto("/");
	await open("Enso tables");
	await button("Add source").click({ timeout: 80000 });
	await page.getByRole("searchbox").fill("Data.read");
	await button("Data.read").click();

	const name = 'my "orders".csv';
	const choose = async (text: string, replace = false, filename = name) => {
		const chooser = page.waitForEvent("filechooser", { timeout: 6000 });
		await page
			.getByText(replace ? "Replace CSV" : "Choose CSV", { exact: true })
			.click({ timeout: 5000 });
		await (await chooser).setFiles({
			name: filename,
			mimeType: "text/csv",
			buffer: Buffer.from(text),
		});
	};
	const label = page.getByLabel(/^Name for /);
	await label.fill("orders");
	await label.blur();
	const card = page.getByRole("article", { name: "orders", exact: true });
	const table = card.getByRole("table");
	await choose("SKU,Units\nCoffee,12\n");
	await expect(table).toContainText("Coffee", { timeout: 35000 });
	await expect(card.getByText(name, { exact: true })).toBeVisible();
	await choose("SKU,Units\nCocoa\n", true, "broken.csv");
	await expect(card.getByRole("alert")).toContainText("Row 2");
	await expect(table).toContainText("Coffee");
	await expect(card.getByText("broken.csv")).toBeVisible();
	await expect(card.getByLabel("Replace CSV for path")).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(card.getByRole("alert")).toHaveCount(0);
	await expect(card.getByText(name, { exact: true })).toBeVisible();
	await choose("SKU,Units\nCocoa,18\n", true);
	await expect(table).toContainText("Cocoa", { timeout: 35000 });
	await expect(page.getByLabel("Replace CSV for path")).toBeFocused({
		timeout: 3000,
	});
	await editAction(page, "Undo");
	await expect(table).toContainText("Coffee", { timeout: 35000 });
	await editAction(page, "Redo");
	await expect(table).toContainText("Cocoa", { timeout: 35000 });
	await open("Bike trips");
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
	await open("Enso tables");
	await expect(table).toContainText("Cocoa", { timeout: 80000 });
	await expect(card.getByText(name, { exact: true })).toBeVisible();
	await page.screenshot({ path: test.info().outputPath("csv-reopened.png") });
	await open("Bike trips");
	await expect(
		page.getByRole("article", { name: "stations", exact: true }),
	).toBeVisible();
}

test("live editing joins and filters two CSVs using discovered controls", async ({
	page,
}) => {
	test.skip(!editing);
	test.setTimeout(240000);
	await withEnsoCleanup(page, joinAndFilter);
});
async function joinAndFilter(page: Page) {
	page.setDefaultTimeout(12000);
	page.on("dialog", (d) => d.accept());
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const card = (name: string) =>
		page.getByRole("article", { name, exact: true });
	const open = async (name: string) => {
		await page.getByLabel("File", { exact: true }).click();
		await button(name).click();
	};
	const add = async (op: string, from?: string) => {
		await button(from ? "Add step from " + from : "Add source").click({
			timeout: 80000,
		});
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("searchbox").fill(op);
		await button(from ? op + " · from " + from : op).click();
	};
	const source = async (name: string, csv: string) => {
		await add("Data.read");
		const label = page.getByLabel(/^Name for /);
		await label.fill(name);
		await label.blur();
		await card(name)
			.getByLabel("Choose CSV for path")
			.setInputFiles({
				name: name + ".csv",
				mimeType: "text/csv",
				buffer: Buffer.from(csv),
			});
		await expect(card(name).getByRole("table")).toBeVisible({ timeout: 35000 });
	};
	const option = async (step: string, name: string) => {
		await button("Add argument to " + step).click();
		await button(name).click();
	};
	await page.goto("/");
	await open("Blank Enso project");
	await expect(button("Add source")).toBeEnabled({ timeout: 80000 });
	await expect(page.getByRole("article")).toHaveCount(0);
	await source("orders", "SKU,Units\n101,12\n102,4\n103,18\n102,15\n101,7\n");
	await editAction(page, "Undo");
	await expect(page.getByRole("article")).toHaveCount(0, { timeout: 35000 });
	await editAction(page, "Redo");
	await expect(card("orders").getByRole("table")).toBeVisible({
		timeout: 35000,
	});
	await source("products", "SKU,Product\n101,Coffee\n102,Tea\n103,Cocoa\n");
	await add("join", "orders");
	const joined = card("join");
	await joined
		.getByLabel("right", { exact: true })
		.selectOption({ label: "products" });
	await expect(joined.getByRole("table")).toBeVisible({ timeout: 35000 });
	await option("join", "on");
	await joined
		.getByLabel("on condition", { exact: true })
		.selectOption({ label: "Equals" });
	const left = joined.getByLabel("on left", { exact: true });
	const right = joined.getByLabel("on right", { exact: true });
	await expect(left).toContainText("Units");
	await expect(right).toContainText("Product");
	await left.selectOption({ label: "SKU" });
	await right.selectOption({ label: "SKU" });
	await button("Apply on").click();
	await expect(joined.getByRole("table")).toContainText("Coffee", {
		timeout: 35000,
	});
	await expect(left).toHaveValue("'SKU'", { timeout: 15000 });
	await expect(joined.getByRole("cell")).toHaveCount(20);
	await expect(card("products").getByLabel("Replace CSV for path")).toBeEnabled(
		{ timeout: 35000 },
	);
	await card("products")
		.getByLabel("Replace CSV for path")
		.setInputFiles({
			name: "products.csv",
			mimeType: "text/csv",
			buffer: Buffer.from("SKU,Description\n101,Coffee\n102,Tea\n103,Cocoa\n"),
		});
	await expect(card("products").getByRole("table")).toContainText(
		"Description",
		{ timeout: 35000 },
	);
	await expect(joined.getByRole("table")).toContainText("Description", {
		timeout: 35000,
	});
	await expect(right).toContainText("Description", { timeout: 15000 });
	await expect(right).not.toContainText("Product");
	await expect(left).not.toContainText("Description");
	await editAction(page, "Undo");
	await expect(right).toContainText("Product", { timeout: 35000 });
	await add("filter", "join");
	const filter = card("filter");
	await filter
		.getByRole("combobox", { name: "column", exact: true })
		.selectOption({ label: "Units" });
	await expect(filter.getByRole("table")).toBeVisible({ timeout: 35000 });
	await option("filter", "filter");
	await filter
		.getByLabel("filter condition", { exact: true })
		.selectOption({ label: "Greater" });
	const than = filter.getByLabel("filter than", { exact: true });
	await than.fill("10");
	await button("Apply filter").click();
	const results = filter.getByRole("table");
	const expected = [
		"101",
		"12",
		"101",
		"Coffee",
		"103",
		"18",
		"103",
		"Cocoa",
		"102",
		"15",
		"102",
		"Tea",
	];
	await expect(results.getByRole("cell")).toHaveText(expected, {
		timeout: 35000,
	});
	await expect(than).toHaveValue("10", { timeout: 35000 });
	await expect(results).toContainText("Coffee");
	await expect(results).toContainText("Tea");
	await expect(results).toContainText("Cocoa");
	await filter.scrollIntoViewIfNeeded();
	await page.screenshot({ path: test.info().outputPath("joined.png") });
	await than.fill("16");
	await button("Apply filter").click();
	await expect(results).not.toContainText("Coffee", { timeout: 35000 });
	await expect(results).toContainText("Cocoa");
	await editAction(page, "Undo");
	await expect(results).toContainText("Coffee", { timeout: 35000 });
	await editAction(page, "Redo");
	await expect(results).not.toContainText("Coffee", { timeout: 35000 });
	await editAction(page, "Undo");
	await expect(results).toContainText("Coffee", { timeout: 35000 });
	await open("Bike trips");
	await expect(card("stations")).toBeVisible();
	await open("Blank Enso project");
	await expect(results.getByRole("cell")).toHaveText(expected, {
		timeout: 80000,
	});
	await button("Load choices for filter").click();
	await expect(than).toHaveValue("10", { timeout: 15000 });
	await button("Load choices for join").click();
	await expect(right).toHaveValue("'SKU'", { timeout: 15000 });
	await expect(results).toContainText("Coffee");
	await open("Bike trips");
	await expect(card("stations")).toBeVisible();
}
