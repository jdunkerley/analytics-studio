import { expect, type Locator, type Page, test } from "@playwright/test";
import { editAction, openCode, openExample } from "./menus";

const button = (p: Page, name: string) =>
	p.getByRole("button", { name, exact: true });
const card = (p: Page, name: string) =>
	p.getByRole("article", { name, exact: true });
async function point(el: Locator) {
	const r = await el.boundingBox();
	if (!r) throw Error("Expected visible control");
	return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}
async function drag(p: Page, start: Locator, end: Locator, shot?: string) {
	const a = await point(start),
		b = await point(end);
	await p.mouse.move(a.x, a.y);
	await p.mouse.down();
	await p.mouse.move(b.x, b.y, { steps: 10 });
	await expect(p.locator(".connection-drag")).toBeVisible();
	if (shot && process.env.CAPTURE_CONNECT)
		await p.screenshot({ path: `.playwright/${shot}.png` });
	await p.mouse.up();
}
test.beforeEach(async ({ page: p }) => {
	await p.setViewportSize({ width: 1400, height: 1060 });
	await p.goto("/");
	await openExample(p, "filter");
	await expect(card(p, "total")).toContainText("596", { timeout: 15000 });
});
test("drag to literal, cancel, reject cycle, connect and undo once", async ({
	page: p,
}) => {
	const b = (name: string) => button(p, name);
	await p
		.getByRole("article", { name: "minimum", exact: true })
		.getByRole("spinbutton", { name: "Value" })
		.fill("160");
	await p.keyboard.press("Enter");
	await expect(card(p, "total")).toContainText("757");
	await b("Change expression for busy").click();
	await p
		.getByLabel("Expression", { exact: true })
		.fill('stations.filter(column="Trips", at_least=200)');
	await p.keyboard.press("Enter");
	await expect(card(p, "total")).toContainText("596");
	const start = await point(b("Add step from minimum"));
	await p.mouse.move(start.x, start.y);
	await p.mouse.down();
	await p.mouse.move(start.x + 20, start.y + 30);
	await expect(p.locator(".connection-drag")).toBeVisible();
	const target = card(p, "busy").locator(".expression [data-input]");
	await expect(target).toHaveAttribute("data-eligible", "true");
	const rect = await target.boundingBox();
	if (!rect) throw Error("Missing threshold");
	await p.mouse.move(rect.x + rect.width / 2, rect.y - 7);
	await expect(p.locator(".connection-hint")).toContainText("200 → minimum");
	await p.keyboard.press("Escape");
	await p.mouse.up();
	await expect(p.getByRole("dialog")).toHaveCount(0);
	await expect(p.locator("[data-eligible]")).toHaveCount(0);
	await drag(p, b("Add step from total"), target);
	await expect(p.getByRole("dialog")).toContainText("cycle");
	await p.keyboard.press("Escape");
	await drag(p, b("Add step from minimum"), target, "connect");
	await expect(p.getByRole("dialog")).toContainText("200 → minimum");
	await b("Cancel").click();
	await expect(card(p, "total")).toContainText("596");
	await b("Add step from minimum").press("Enter");
	await b("Connect minimum to an input…").press("Enter");
	await b("Connect · busy.at_least: 200 → minimum").press("Enter");
	await expect(card(p, "total")).toContainText("757");
	await openCode(p);
	await expect(
		p.getByRole("textbox", { name: "Workflow source" }),
	).toContainText("at_least=minimum");
	await editAction(p, "Undo");
	await expect(card(p, "total")).toContainText("596");
	await expect(target).toHaveText("200");
	await drag(
		p,
		b("Add step from minimum"),
		card(p, "busy").locator("[data-receiver]"),
	);
	await expect(p.getByRole("dialog")).toContainText("Choose a table");
	await b("Cancel").click();
});
test("empty drops browse with source and moving a dot swaps two table inputs", async ({
	page: p,
}) => {
	const b = (name: string) => button(p, name);
	const start = await point(b("Add step from stations"));
	const used = await point(b("Move busy connection to total table"));
	await p.mouse.move(used.x, used.y);
	await p.mouse.down();
	await p.mouse.move(start.x + 90, start.y + 38, { steps: 6 });
	await p.mouse.up();
	await p.evaluate(
		() =>
			new Promise((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(resolve)),
			),
	);
	await expect(p.getByRole("dialog")).toHaveCount(0);
	await p.mouse.move(start.x, start.y);
	await p.mouse.down();
	await p.mouse.move(start.x + 90, start.y + 38, { steps: 6 });
	await p.mouse.up();
	await expect(b("Sum · from stations")).toBeVisible();
	await b("Sum · from stations").click();

	await expect(card(p, "otherTotal")).toContainText("855");
	const dot = b("Move busy connection to total table");
	await drag(p, dot, b("Trace otherTotal table to stations"));
	await expect(p.getByRole("dialog")).toContainText(
		"total.table: busy → stations",
	);
	if (process.env.CAPTURE_CONNECT)
		await p.screenshot({ path: ".playwright/swap.png" });
	await p.keyboard.press("Escape");
	await dot.press("Enter");
	await p
		.getByRole("button", { name: /Swap inputs.*otherTotal/ })
		.press("Enter");
	await expect(card(p, "otherTotal")).toContainText("596");
	await expect(card(p, "total")).toContainText("855");
	await expect(b("Add step from busy")).toBeFocused();
	await editAction(p, "Undo");
	await expect(card(p, "otherTotal")).toContainText("855");
	await expect(card(p, "total")).toContainText("596");
});
test("a clipped receiver cannot capture a drop beyond the canvas", async ({
	page: p,
}) => {
	const start = await point(button(p, "Add step from stations"));
	const port = card(p, "busy").locator("[data-receiver]");
	const canvas = p.getByRole("region", { name: "Workflow", exact: true });
	const limit = await port.evaluate(
		(el) =>
			el.getBoundingClientRect().top -
			(el.closest(".canvas")?.getBoundingClientRect().top ?? 0) -
			3,
	);
	await canvas.evaluate((el, h) => {
		el.style.maxHeight = h + "px";
	}, limit);
	const end = await point(port);
	const bottom = await canvas.evaluate(
		(el) => el.getBoundingClientRect().bottom,
	);
	expect(end.y).toBeGreaterThan(bottom);
	expect(end.y - bottom).toBeLessThan(19);
	await p.mouse.move(start.x, start.y);
	await p.mouse.down();
	await p.mouse.move(end.x, end.y, { steps: 8 });
	await expect(p.locator(".connection-hint")).toContainText("Drop on an input");
	await p.mouse.up();
	await expect(p.getByRole("dialog")).toHaveCount(0);
});
