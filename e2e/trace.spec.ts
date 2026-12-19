import { expect, test } from "@playwright/test";

test("trace inputs and rewire only the threshold", async ({ page: p }) => {
	await p.goto("/");
	await p.getByRole("combobox", { name: "Example" }).selectOption("filter");
	const button = (name: string) => p.getByRole("button", { name, exact: true });
	const card = (name: string) => p.getByRole("article", { name, exact: true });
	const editor = p.getByRole("textbox", { name: "Workflow source" });
	await expect(card("total")).toContainText("596", { timeout: 15000 });
	async function aligned(n: number) {
		await expect
			.poll(() =>
				p.locator(".stream-graph").evaluate((g) => {
					const ports = g.querySelectorAll("[data-source]");
					const paths = g.querySelectorAll("svg > path[data-producer]");
					if (paths.length !== ports.length) return -1;
					for (const [i, port] of Array.from(ports).entries()) {
						const path = paths[i] as SVGPathElement;
						const source = g
							.querySelector(
								`[data-node="${port.getAttribute("data-source")}"]`,
							)
							?.getBoundingClientRect();
						const target = port.getBoundingClientRect();
						const bounds = g.getBoundingClientRect();
						const start = path.getPointAtLength(0),
							end = path.getPointAtLength(path.getTotalLength());
						if (
							!source ||
							source.bottom >= target.top ||
							Math.abs(start.y + bounds.top - source.bottom) > 1 ||
							Math.abs(start.x + bounds.left - source.left - source.width / 4) >
								1 ||
							Math.abs(end.x + bounds.left - target.left - target.width / 2) >
								1 ||
							Math.abs(end.y + bounds.top - target.top) > 1
						)
							return -2;
						if (
							port.getAttribute("data-kind") === "table" &&
							Math.abs(start.x - end.x) > 1
						)
							return -3;
					}
					return ports.length;
				}),
			)
			.toBe(n);
	}
	await aligned(3);
	await button("Expression for busy").click();
	await button("Result for stations").click();
	await p.setViewportSize({ width: 860, height: 810 });
	await aligned(3);
	await button("Trace busy table to stations").click();
	await expect(card("stations")).toBeFocused();
	await button("Trace busy table to stations").focus();
	await p.keyboard.press("Tab");
	await expect(button("Trace busy at_least to minimum")).toBeFocused();
	await p.keyboard.press("Enter");
	await expect(card("minimum")).toBeFocused();
	await button("Result for stations").click();
	await aligned(3);
	const lines = await editor.locator(".cm-line").allTextContents();
	await editor.press("ControlOrMeta+a");
	await p.keyboard.insertText("unfinished");
	await expect(p.getByRole("alert")).toBeVisible();
	await button("Trace busy table to stations").click();
	await expect(card("stations")).toHaveCSS("outline-style", "solid");
	await button("Discard").click();
	await editor.press("ControlOrMeta+a");
	await p.keyboard.insertText(["higher = 300", ...lines].join("\n"));
	const prompt = p.waitForEvent("dialog");
	const apply = button("Apply").click();
	const dialog = await prompt;
	await dialog.dismiss();
	await apply;
	await expect(button("Apply")).toBeEnabled();
	await button("Discard").click();
	lines.splice(2, 0, "higher = 300");
	await editor.press("ControlOrMeta+a");
	await p.keyboard.insertText(lines.join("\n"));
	await button("Apply").click();
	const reconnect = button("Reconnect at_least for busy");
	await reconnect.press("Enter");
	await expect(p.getByRole("combobox", { name: "Source" })).toBeFocused();
	await button("Cancel").press("Enter");
	await expect(reconnect).toBeFocused();
	await reconnect.click();
	await p
		.getByRole("combobox", { name: "Source" })
		.selectOption({ label: "higher" });
	await button("Connect").click();
	await expect(card("total")).toContainText("384");
	await expect(reconnect).toBeFocused();
	await expect(editor).toContainText("at_least=higher");
	await aligned(3);
	await reconnect.click();
	await p
		.getByRole("combobox", { name: "Source" })
		.selectOption({ label: "Literal" });
	await p.getByLabel("Threshold", { exact: true }).fill("-1");
	await button("Connect").click();
	await expect(p.getByRole("alert")).toBeVisible();
	await expect(editor).toContainText("at_least=higher");
	await p.getByLabel("Threshold", { exact: true }).fill("160");
	await button("Connect").click();
	await expect(card("total")).toContainText("757");
	await aligned(2);
	await reconnect.click();
	await p
		.getByRole("combobox", { name: "Source" })
		.selectOption({ label: "minimum" });
	await button("Connect").click();
	await expect(card("total")).toContainText("596");
	for (const [token, total] of [
		["160", "757"],
		["higher", "384"],
		["minimum", "596"],
	] as const) {
		await button("Undo").click();
		await expect(editor).toContainText(
			`stations.filter(column="Trips", at_least=${token})`,
		);
		await expect(card("total")).toContainText(total);
		await aligned(token === "160" ? 2 : 3);
	}
});
