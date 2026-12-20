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
				p.locator(".stream-graph .step").evaluateAll((nodes) =>
					nodes.every((node) => {
						// Only the SVG connects steps. No rail extends through the result.
						if (getComputedStyle(node, "::before").content !== "none")
							return false;
						if (
							node.hasAttribute("data-member") &&
							getComputedStyle(node, "::after").content !== "none"
						)
							return false;
						const anchor =
							node.querySelector(".expression:not([hidden])") ??
							node.querySelector(".step-heading");
						if (!anchor) return false;
						const rect = anchor.getBoundingClientRect();
						const dot = node
							.querySelector("[data-receiver]")
							?.getBoundingClientRect();
						const center = dot
							? dot.top + dot.height / 2
							: node.getBoundingClientRect().top +
								Number.parseFloat(getComputedStyle(node, "::after").top) +
								5;
						return (
							Math.abs(center - rect.top - Math.min(14, rect.height / 2)) < 2
						);
					}),
				),
			)
			.toBe(true);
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
						const title = port
							.closest("article")
							?.querySelector(".step-heading .text-accent")
							?.getBoundingClientRect();
						if (title) {
							for (let k = 0; k < path.getTotalLength(); k += 3) {
								const point = path.getPointAtLength(k);
								const x = point.x + bounds.left,
									y = point.y + bounds.top;
								if (
									x > title.left &&
									x < title.right &&
									y > title.top &&
									y < title.bottom
								)
									return -5;
							}
						}
						const start = path.getPointAtLength(0),
							end = path.getPointAtLength(path.getTotalLength());
						if (
							!source ||
							source.bottom >= target.top ||
							Math.abs(start.y + bounds.top - source.bottom) > 1 ||
							Math.abs(start.x + bounds.left - source.left - 14) > 1 ||
							Math.abs(end.x + bounds.left - target.left - target.width / 2) >
								1 ||
							Math.abs(
								end.y +
									bounds.top -
									target.top -
									(port.hasAttribute("data-receiver") ? target.height / 2 : 0),
							) > 1
						)
							return -2;
						if (port.hasAttribute("data-receiver")) {
							const node = port.closest("article");
							const anchor =
								node?.querySelector<HTMLElement>(".expression:not([hidden])") ??
								node?.querySelector<HTMLElement>(".step-heading");
							if (
								!anchor ||
								Math.abs(
									target.top +
										target.height / 2 -
										anchor.getBoundingClientRect().top -
										14,
								) > 2
							)
								return -4;
						}
						if (
							port.hasAttribute("data-receiver") &&
							Math.abs(start.x - end.x) > 1
						)
							return -3;
					}
					return ports.length;
				}),
			)
			.toBe(n);
	}
	await expect(card("busy").locator(".expression")).toHaveText(
		'filter(column="Trips", at_least=minimum)',
	);
	await expect(button("Trace busy at_least to minimum")).toHaveText("minimum");
	await expect(button("Trace total table to busy")).toHaveText("busy");
	await aligned(3);
	await button("Result for busy").click();
	await expect(button("Result for busy")).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await aligned(3);
	await button("Result for busy").click();
	await expect(button("Result for busy")).toHaveAttribute(
		"aria-expanded",
		"true",
	);
	for (const name of ["stations", "minimum", "total"]) {
		await button("Expression for " + name).click();
		await aligned(3);
		await button("Expression for " + name).click();
	}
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
	await editor.press("Escape");
	const prompt = p.waitForEvent("dialog");
	await editor.press("ControlOrMeta+a");
	const write = p.keyboard.insertText(["higher = 300", ...lines].join("\n"));
	await (await prompt).dismiss();
	await write;
	await expect(button("Rename minimum")).toBeVisible();
	lines.splice(2, 0, "higher = 300");
	await editor.press("ControlOrMeta+a");
	await p.keyboard.insertText(lines.join("\n"));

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
