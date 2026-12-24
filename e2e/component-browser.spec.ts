import { expect, test } from "@playwright/test";
import { chooseTheme, openExample } from "./menus";

test("browse compatible components and share favourites with wire insertion", async ({
	page,
}) => {
	await page.goto("/");
	await openExample(page, "filter");
	const button = (name: string) =>
		page.getByRole("button", { name, exact: true });
	const total = page.getByRole("article", { name: "total", exact: true });
	await expect(total).toContainText("596", { timeout: 15000 });
	await button("Actions for busy").click();
	await button("Remove busy").click();
	await button("Remove step").click();
	await expect(total).toContainText("855");
	const add = button("Add step from stations");
	const panel = page.getByRole("dialog");
	const search = page.getByRole("searchbox");
	await chooseTheme(page, "Light");
	await add.click();
	await expect(search).toBeFocused();
	await expect(panel).toBeInViewport({ ratio: 1 });
	const anchor = await add.boundingBox();
	if (!anchor) throw Error("Missing trigger");
	// When vertical space is limited, the full-height browser opens beside the output.
	expect((await panel.boundingBox())?.x).toBeCloseTo(
		anchor.x + anchor.width + 10,
		0,
	);
	await expect(button("Number")).toHaveCount(0);
	if (process.env.CAPTURE_BROWSER)
		await page.screenshot({ path: ".playwright/components.png" });
	await button("Transform").click();
	await expect(button("Sum · from stations")).toHaveCount(0);
	await button("Favourite Filter · from stations").click();
	await button("Favourites").click();
	await expect(panel).toContainText("Table of rows");
	await search.fill("TOTAL");
	await search.press("ArrowDown");
	await expect(button("Sum · from stations")).toBeFocused();
	await expect(button("Sum · from stations")).toHaveAccessibleDescription(
		/Column.*Number/,
	);
	await page.keyboard.press("Escape");
	await expect(panel).toBeHidden();
	await add.click();
	await search.fill("TOTAL");
	await expect(search).toHaveValue("TOTAL");
	await search.fill("");
	await button("Favourites").click();
	await expect(button("Favourites")).toHaveAttribute("aria-pressed", "true");
	await page.setViewportSize({ width: 720, height: 400 });
	// Resize handlers run on the next browser frame. Read both rectangles together.
	await expect
		.poll(() =>
			add.evaluate((el) => {
				const panel = el.parentElement?.querySelector("dialog[open]");
				if (!panel) return false;
				const a = el.getBoundingClientRect(),
					b = panel.getBoundingClientRect();
				return (
					b.bottom <= innerHeight &&
					b.top >= 0 &&
					(b.bottom <= a.top || b.top >= a.bottom)
				);
			}),
		)
		.toBe(true);
	const picker = await panel.boundingBox();
	if (!picker) throw Error("Expected visible picker");
	await search.fill("where");
	await expect.poll(async () => (await panel.boundingBox())?.y).toBe(picker.y);
	await page.keyboard.press("Escape");
	await expect(add).toBeFocused();
	await add.click();
	await page.mouse.click(704, 16);
	await expect(panel).toBeHidden();
	await chooseTheme(page, "Dark");
	await page.setViewportSize({ width: 390, height: 690 });
	const wire = button("Insert filter between stations and total");
	await wire.click();
	await button("Favourites").click();
	await expect(button("Favourite Insert filter")).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(panel).toBeInViewport({ ratio: 1 });
	await expect(button("Insert filter")).toBeInViewport({ ratio: 1 });
	if (process.env.CAPTURE_BROWSER)
		await page.screenshot({ path: ".playwright/components-wire.png" });
	// Exercise overflow independently of font metrics on the host.
	const constraint = await page.addStyleTag({
		content: ".component-panel { max-height: 240px !important }",
	});
	await expect(button("Cancel")).toBeInViewport({ ratio: 1 });
	await constraint.evaluate((node) => node.parentNode?.removeChild(node));
	await search.fill("unavailable");
	await expect(button("Insert filter")).toBeHidden();
	await expect(button("Cancel")).toBeVisible();
	await search.focus();
	await page.keyboard.press("Escape");
	await expect(wire).toBeFocused();
	await wire.click();
	await expect(search).toHaveValue("");
	await expect(button("Insert filter")).toHaveAccessibleDescription(
		/stations · Minimum trips/,
	);
	await expect(button("Insert")).toHaveCount(0);
	await expect(page.getByLabel("Minimum trips")).toHaveCount(0);
	await search.fill("where");
	await search.press("Enter");
	await expect(panel).toHaveCount(0);
	await expect(total).toContainText("596");
	await expect(
		page.getByRole("article", { name: "busy" }).getByRole("spinbutton"),
	).toHaveValue("200");
});
