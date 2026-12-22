import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { editAction, openExample } from "./menus";

test("wide output rows and skipped connections stay clear of adjacent cards", async ({
	page,
}) => {
	await page.setViewportSize({ width: 750, height: 950 });
	await page.goto("/");
	await openExample(page, "filter");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const card = (name: string) =>
		page.getByRole("article", { name, exact: true });
	await expect(card("total")).toContainText("596", { timeout: 15000 });
	await button("Actions for busy").click();
	await button("Remove busy").click();
	await button("Remove step").click();
	await expect(card("total")).toContainText("855");
	// The bike adapter caps the number of consumers. Exercise the real
	// output styles with twelve copies of its slot at minimum grid width.
	const layout = await card("stations").evaluate((node) => {
		const slot = node.querySelector(".output-slot");
		const add = node.querySelector(".output-add");
		if (!slot || !add) throw Error("Missing output controls");
		const copies = Array.from({ length: 11 }, () => slot.cloneNode(true));
		slot.after(...copies);
		const dots = Array.from(node.querySelectorAll(".output-dot"), (d) =>
			d.getBoundingClientRect(),
		);
		const box = node.getBoundingClientRect(),
			button = add.getBoundingClientRect();
		const result = {
			width: box.width,
			count: dots.length,
			button: button.width,
			inside:
				button.right <= box.right &&
				dots.every(
					(d, i) =>
						d.width === 10 &&
						d.left >= box.left &&
						d.right < (dots[i + 1]?.left ?? button.left),
				),
		};
		for (const copy of copies) copy.parentNode?.removeChild(copy);
		return result;
	});
	expect(layout).toEqual({ width: 360, count: 12, button: 28, inside: true });

	await button("Add step from stations").click();
	await button("Sum · from stations").click();

	await expect(card("otherTotal")).toContainText("855");
	// Model two consumers that also depend on a step in the middle row.
	await card("minimum").evaluate((node) => {
		node.style.gridRow = "2";
		node.style.gridColumn = "1";
	});
	for (const name of ["total", "otherTotal"]) {
		await card(name).evaluate((node) => {
			node.style.gridRow = "3";
		});
	}
	await button("Result for minimum").click();
	await button("Result for minimum").click();
	await expect
		.poll(() =>
			page.locator(".stream-graph:visible").evaluate((graph) => {
				const paths = graph.querySelectorAll<SVGPathElement>(
					"path[data-producer='stations']",
				);
				const card = graph
					.querySelector('[data-node="minimum"]')
					?.getBoundingClientRect();
				if (paths.length !== 2 || !card) return false;
				const box = graph.getBoundingClientRect();
				const exits: number[] = [];
				const lanes: number[] = [];
				for (const path of paths) {
					let exit: number | undefined;
					let lane: number | undefined;
					const length = path.getTotalLength();
					if (path.getPointAtLength(length).y + box.top <= card.bottom)
						return false;
					for (let i = 0; i < length; i++) {
						const pt = path.getPointAtLength(i);
						if (pt.y + box.top < card.top && pt.x + box.left <= card.left)
							exit ??= pt.y;
						if (pt.y + box.top >= card.top + card.height / 2) lane ??= pt.x;
						if (
							pt.y + box.top >= card.top &&
							pt.y + box.top <= card.bottom &&
							pt.x + box.left >= card.left &&
							pt.x + box.left <= card.right
						)
							return false;
					}
					if (exit === undefined || lane === undefined) return false;
					exits.push(exit);
					lanes.push(lane);
				}
				return [exits, lanes].every(
					(values) => Math.max(...values) - Math.min(...values) >= 3,
				);
			}),
		)
		.toBe(true);
});

test("add a branch from the next dot and insert on its wire only", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "filter");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const card = (name: string) =>
		page.getByRole("article", { name, exact: true });
	await expect(card("total")).toContainText("596", { timeout: 15000 });
	await button("Actions for busy").click();
	await button("Remove busy").click();
	await button("Remove step").click();
	await expect(card("total")).toContainText("855");
	const dots = card("stations").locator(".output-dot");
	await expect(dots).toHaveCount(1);
	const add = button("Add step from stations");
	const center = (el: Element) => {
		const r = el.getBoundingClientRect();
		return r.left + r.width / 2;
	};
	const next = await add.evaluate(center);
	await add.click();
	await button("Sum · from stations").click();

	await expect(card("otherTotal")).toContainText("855");
	await expect(dots).toHaveCount(2);
	expect(await dots.nth(1).evaluate(center)).toBeCloseTo(next, 0);
	await expect(card("otherTotal")).toHaveCSS("grid-column-start", "2");
	await expect(page.locator(".source-slot")).toHaveCSS("grid-row-start", "1");
	const insert = button("Insert filter between stations and otherTotal");
	await expect(insert).toBeVisible();
	await expect
		.poll(() =>
			page.locator(".stream-graph:visible").evaluate((g) => {
				const paths = g.querySelectorAll<SVGPathElement>(
					"path[data-producer='stations']",
				);
				const dots = g.querySelectorAll(".output-dot");
				const buttons = g.querySelectorAll(".wire-insert");
				const bounds = g.getBoundingClientRect();
				return (
					paths.length === 2 &&
					Array.from(paths).every((path, i) => {
						const dot = dots[i]?.getBoundingClientRect(),
							button = buttons[i]?.getBoundingClientRect();
						if (!dot || !button) return false;
						const start = path.getPointAtLength(0);
						return (
							Math.abs(start.x + bounds.left - dot.left - dot.width / 2) < 1 &&
							path.isPointInStroke(
								new DOMPoint(
									button.left + button.width / 2 - bounds.left,
									button.top + button.height / 2 - bounds.top,
								),
							)
						);
					})
				);
			}),
		)
		.toBe(true);
	await insert.press("Enter");
	await expect(
		page.getByRole("dialog", {
			name: "Insert filter between stations and otherTotal",
		}),
	).toBeVisible();
	await button("Cancel").click();
	await expect(insert).toBeFocused();
	await insert.click();
	await button("Insert filter").click();
	await expect(card("otherTotal")).toContainText("596");
	await expect(card("total")).toContainText("855");
	await expect(button("Trace otherTotal table to busy")).toBeVisible();
	await editAction(page, "Undo");
	await expect(card("otherTotal")).toContainText("855");
	await expect(insert).toBeVisible();
	await button("Actions for stations").click();
	await button("Show in Code").click();
	const editor = page.getByRole("textbox", { name: "Workflow source" });
	await editor.press("ControlOrMeta+a");
	await page.keyboard.insertText("unfinished");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(insert).toBeDisabled();
	await editor.press("Escape");
	await expect(insert).toBeEnabled();
});

test("split one sum input and safely restore the shared table", async ({
	page: p,
}) => {
	await p.emulateMedia({ colorScheme: "dark" });
	await p.setViewportSize({ width: 1440, height: 1580 });
	await p.goto("/");
	await openExample(p, "filter");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const card = (name: string) => p.getByRole("article", { name, exact: true });
	const editor = p.getByRole("textbox", { name: "Workflow source" });
	const totals = async (a: string, b: string) => {
		await expect(card("total").getByText(a, { exact: true })).toBeVisible();
		await expect(
			card("otherTotal").getByText(b, { exact: true }),
		).toBeVisible();
	};
	await expect(card("total")).toContainText("596", { timeout: 15000 });
	await b("Actions for stations").click();
	await expect(b("Remove stations")).toBeDisabled();
	await b("Actions for busy").click();
	await b("Remove busy").click();
	await expect(p.getByRole("combobox", { name: "Replacement" })).toHaveValue(
		"stations",
	);
	await b("Cancel").click();
	await expect(p.locator('[data-history="undo"]')).toBeDisabled();
	await b("Actions for busy").click();
	await b("Remove busy").click();
	await b("Remove step").click();
	await expect(card("total")).toContainText("855");
	await b("Add source").click();
	await p.getByRole("searchbox").fill("stations");
	const entries = await p
		.getByRole("dialog")
		.locator(".component-choice strong")
		.allTextContents();
	expect(entries).toEqual(["Filter · from stations", "Sum · from stations"]);
	await b("Cancel").click();
	await b("Actions for stations").click();
	await b("Show in Code").click();
	await p.keyboard.press("Control+Space");
	const suggestions = p.locator(".cm-completionLabel");
	await expect(suggestions).toHaveText(entries);
	if (process.env.CAPTURE_WORKFLOW)
		await p.screenshot({ path: ".playwright/code13.png" });
	await p.keyboard.press("ArrowDown");
	await expect(
		p.locator(".cm-tooltip-autocomplete [aria-selected=true]"),
	).toContainText("Sum");
	await p.keyboard.press("Enter");
	await expect(editor).toContainText(
		'otherTotal = sum(stations, column="Trips")',
	);

	await totals("855", "855");
	const insert = b("Insert filter before total");
	await b("Actions for total").click();
	await insert.click();
	await b("Cancel").click();
	await b("Actions for total").click();
	await insert.click();
	await b("Insert filter").click();
	await totals("596", "855");
	const threshold = card("busy").getByRole("spinbutton");
	await expect(threshold).toHaveValue("200");
	await threshold.fill("-1");
	await threshold.press("Enter");
	await expect(card("busy").getByRole("alert")).toContainText("non-negative");
	await threshold.press("Escape");
	await expect(threshold).toHaveValue("200");
	await expect(b("Trace total table to busy")).toBeVisible();
	await expect(b("Trace otherTotal table to stations")).toBeVisible();
	if (process.env.CAPTURE_WORKFLOW) {
		await p.screenshot({ path: ".playwright/fork13.png" });
		await p.emulateMedia({ colorScheme: "light" });
		await p.screenshot({ path: ".playwright/light13.png" });
	}
	await b("Actions for busy").click();
	await b("Remove busy").click();
	await b("Remove step").click();
	await totals("855", "855");
	await editAction(p, "Undo");
	await totals("596", "855");
	await b("Rename busy").click();
	const name = p.getByLabel("Name", { exact: true });
	await name.fill("unfinished");
	await expect(p.locator('[data-history="undo"]')).toBeDisabled();
	await expect(p.locator('[data-history="redo"]')).toBeDisabled();
	await expect(b("Rename stations")).toBeDisabled();
	await expect(
		p.getByRole("combobox", { name: "at_least", exact: true }),
	).toBeDisabled();
	await expect(name).toHaveValue("unfinished");
	await name.press("Escape");
	await expect(p.locator('[data-history="redo"]')).toBeEnabled();
	await editAction(p, "Undo");
	await totals("855", "855");
	await editAction(p, "Undo");
	await expect(card("otherTotal")).toHaveCount(0);
});
test("completion protects card edits and preserves a reopened CRLF source", async ({
	page: p,
}) => {
	await p.goto("/");
	await openExample(p, "filter");
	const b = (name: string) => p.getByRole("button", { name, exact: true });
	const editor = p.getByRole("textbox", { name: "Workflow source" });
	const source = '# note\r\nstations = sample("Bike trips")';
	const project = {
		version: 2,
		adapter: "bike-trips",
		input: "bike-trips",
		source,
		steps: [{ name: "stations", id: "stations", bindings: [] }],
	};
	await p.getByLabel("File", { exact: true }).click();
	await b("Open Project").click();
	await p.getByLabel("Workflow file").setInputFiles({
		name: "sample.json",
		mimeType: "application/json",
		buffer: Buffer.from(JSON.stringify(project)),
	});
	await b("Open workflow").click();
	await expect(b("Rename minimum")).toHaveCount(0);
	await b("Rename stations").click();
	const field = p.getByLabel("Name", { exact: true });
	await field.fill("unsubmitted");
	await field.press("Escape");
	await expect(b("Rename stations")).toBeVisible();
	async function complete() {
		await b("Actions for stations").click();
		await b("Show in Code").click();
		await p.keyboard.press("Control+Space");
		await expect(p.locator(".cm-completionLabel").first()).toHaveText(
			"Filter · from stations",
		);
		await p.keyboard.press("Enter");
		await expect(b("Rename busy")).toBeVisible();
	}
	await editor.press("ControlOrMeta+a");
	await editor.press("Backspace");
	await expect(
		p.getByRole("heading", { name: "Start a workflow" }),
	).toBeVisible();
	await editor.press("ControlOrMeta+z");
	await expect(b("Rename stations")).toBeVisible();
	await complete();
	await editor.press("ControlOrMeta+z");
	await expect(b("Rename busy")).toHaveCount(0);
	await complete();
	await b("Rename stations").click();
	await field.fill("stillEditing");
	await field.press("Escape");
	await p.getByLabel("File", { exact: true }).click();
	await b("Export project").click();
	const download = p.waitForEvent("download");
	await b("Download project").click();
	const saved = JSON.parse(
		await readFile(await (await download).path(), "utf8"),
	);
	expect(saved.source).toBe(
		source + '\r\nbusy = stations.filter(column="Trips", at_least=200)',
	);
});
test("theme follows the system unless overridden", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("/");
	const theme = page.getByRole("combobox", { name: "Theme" });
	const body = page.locator("body");
	await expect(theme).toHaveValue("system");
	const dark = await body.evaluate(
		(el) => getComputedStyle(el).backgroundColor,
	);
	await page.emulateMedia({ colorScheme: "light" });
	await expect(body).not.toHaveCSS("background-color", dark);
	await theme.selectOption("dark");
	await page.reload();
	await expect(theme).toHaveValue("dark");
	await expect(body).toHaveCSS("background-color", dark);
	await theme.selectOption("light");
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(body).not.toHaveCSS("background-color", dark);
	await theme.selectOption("system");
	await expect(body).toHaveCSS("background-color", dark);
	expect(
		await page.evaluate(() => localStorage.getItem("studio.theme")),
	).toBeNull();
});
test("uses the system or stored theme before the application bundle loads", async ({
	page,
}) => {
	await page.route("**/*.js", (route) => route.abort());
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("/");
	await expect(page.locator("#root")).toBeEmpty();
	await expect(page.locator("body")).toHaveCSS(
		"background-color",
		"rgb(3, 3, 3)",
	);
	await page.evaluate(() => localStorage.setItem("studio.theme", "light"));
	await page.reload();
	await expect(page.locator("#root")).toBeEmpty();
	await expect(page.locator("body")).toHaveCSS(
		"background-color",
		"rgb(250, 251, 253)",
	);
});
test("Code shares card and input colors in both themes", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("button", { name: "Code", exact: true }).click();
	for (const theme of ["light", "dark"]) {
		await page.getByLabel("Theme", { exact: true }).selectOption(theme);
		const expected = await page
			.locator('[data-node="stations"] .text-accent')
			.first()
			.evaluate((el) => getComputedStyle(el).color);
		await expect(
			page.locator(".read-only .port[data-source='stations'] span"),
		).toHaveCSS("color", expected);
		await expect(page.locator("pre .reference")).toHaveCSS("color", expected);
	}
	await openExample(page, "filter");
	const code = page.locator(".cm-content");
	const color = async (selector: string) =>
		page
			.locator(".stream-graph:visible " + selector)
			.first()
			.evaluate((el) => getComputedStyle(el).color);
	for (const theme of ["light", "dark"]) {
		await page.getByLabel("Theme", { exact: true }).selectOption(theme);
		await expect(code.locator(".identifier").first()).toHaveCSS(
			"color",
			await color('[data-node="stations"] .text-accent'),
		);
		await expect(code.locator(".function", { hasText: "filter" })).toHaveCSS(
			"color",
			await color('[data-node="busy"] .function'),
		);
		await expect(code.locator(".reference", { hasText: "minimum" })).toHaveCSS(
			"color",
			await color('[data-node="minimum"] .text-accent'),
		);
		for (const kind of ["argument", "string", "number"])
			await expect(code.locator("." + kind).first()).toHaveCSS(
				"color",
				await color(".expression ." + kind),
			);
	}
});
