import { expect, test } from "@playwright/test";

for (const renderer of ["html", "flow"]) {
	test(renderer, async ({ page }) => {
		page.setDefaultTimeout(3000);
		await page.setViewportSize({ width: 1200, height: 900 });
		await page.goto(`/?${renderer}`);
		const samples = [];
		await page.evaluate(() => {
			document.addEventListener(
				"click",
				(event) => {
					if (
						!event.target.closest("#busy button") ||
						event.target.closest(".inputs")
					)
						return;
					const position = () => {
						const wire = document.querySelector(
							'path[data-wire="sum"],[data-id="sum"] .react-flow__edge-path',
						);
						return wire
							?.getPointAtLength(0)
							.matrixTransform(wire.getScreenCTM()).y;
					};
					window.observer?.disconnect();
					window.firstFrame = null;
					requestAnimationFrame(() => {
						const port = document
							.querySelector('[data-port="busy-out"]')
							.getBoundingClientRect();
						const y = position();
						window.firstFrame =
							y === undefined ? "missing" : Math.abs(y - port.bottom);
					});
					const before = position();
					const start = performance.now();
					window.pathLatency = null;
					const observer = new MutationObserver(() => {
						const current = position();
						if (current !== undefined && Math.abs(current - before) > 2) {
							window.pathLatency = performance.now() - start;
							observer.disconnect();
						}
					});
					window.observer = observer;
					observer.observe(document.querySelector("main"), {
						subtree: true,
						childList: true,
						attributes: true,
						attributeFilter: ["d", "transform", "style"],
					});
				},
				{ capture: true },
			);
		});
		const button = (name) => page.getByRole("button", { name, exact: true });
		async function measure(action, count) {
			const sample = await page.evaluate(async () => {
				await new Promise((resolve) =>
					requestAnimationFrame(() => requestAnimationFrame(resolve)),
				);
				const wires = [
					...document.querySelectorAll(
						"path[data-wire], .react-flow__edge-path",
					),
				];
				const point = (port, source) => {
					const box = port.getBoundingClientRect();
					return {
						x: box.left + box.width / 2,
						y: source ? box.bottom : box.top,
					};
				};
				const unrelated = [...document.querySelectorAll("article")];
				return {
					ms: window.pathLatency,
					firstFrame: window.firstFrame,
					edges: wires.map((path) => {
						const id =
							path.dataset.wire ?? path.closest(".react-flow__edge").dataset.id;
						const from = {
							table: "stations",
							threshold: "minimum",
							sum: "busy",
							also: "stations",
						}[id];
						const source = document.querySelector(`[data-port="${from}-out"]`);
						const target = document.querySelector(`[data-port="${id}"]`);
						const at = (f) =>
							path
								.getPointAtLength(path.getTotalLength() * f)
								.matrixTransform(path.getScreenCTM());
						const drift = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
						const crossing = unrelated
							.filter((el) => !el.contains(source) && !el.contains(target))
							.some((el) => {
								const rect = el.getBoundingClientRect();
								for (let i = 1; i < 100; i++) {
									const p = at(i / 100);
									if (
										p.x > rect.left &&
										p.x < rect.right &&
										p.y > rect.top &&
										p.y < rect.bottom
									)
										return true;
								}
								return false;
							});
						return {
							id,
							sourceY: at(0).y,
							targetY: at(1).y,
							drift: Math.max(
								drift(at(0), point(source, true)),
								drift(at(1), point(target, false)),
							),
							crossing,
						};
					}),
				};
			});
			expect(sample.edges.map((edge) => edge.id).sort()).toEqual(
				count === 3
					? ["sum", "table", "threshold"]
					: ["also", "sum", "table", "threshold"],
			);
			await expect(button("Threshold from Minimum")).toBeVisible();
			for (const edge of sample.edges) {
				expect(edge.drift).toBeLessThanOrEqual(2);
				expect(edge.crossing).toBe(false);
			}
			if (!["initial", "wrap", "restore", "fork"].includes(action)) {
				expect(sample.ms).toEqual(expect.any(Number));
				expect(Number.isFinite(sample.firstFrame)).toBe(true);
				if (renderer === "html")
					expect(sample.firstFrame).toBeLessThanOrEqual(2);
			} else {
				sample.ms = null;
				sample.firstFrame = null;
			}
			samples.push({ action, ...sample });
		}
		async function trace() {
			for (const [label, id] of [
				["Table from Stations", "stations"],
				["Threshold from Minimum", "minimum"],
			]) {
				for (let i = 0; i < 20; i++) {
					if (
						await button(label).evaluate((el) => el === document.activeElement)
					)
						break;
					await page.keyboard.press("Tab");
				}
				await expect(button(label)).toBeFocused();
				await page.keyboard.press("Enter");
				await expect(page.locator(`#${id}`)).toBeFocused();
				await expect(page.locator(`#${id}`)).toHaveCSS(
					"outline-style",
					"solid",
				);
			}
		}
		await expect(
			page.locator("path[data-wire], .react-flow__edge-path"),
		).toHaveCount(3);
		await trace();
		await measure("initial", 3);
		for (const fork of [false, true]) {
			if (fork) {
				await button("Add second consumer").click();
				await expect(
					page.locator("path[data-wire], .react-flow__edge-path"),
				).toHaveCount(4);
				await measure("fork", 4);
				await button("All rows from Stations").focus();
				await page.keyboard.press("Enter");
				await expect(page.locator("#stations")).toBeFocused();
			}
			for (const name of [
				"Fold expression",
				"Hide result",
				"Show result",
				"Expand expression",
			]) {
				await button(name).click();
				await measure(name, fork ? 4 : 3);
				await expect(page.locator("#busy code")).toHaveCount(
					name === "Expand expression" ? 1 : 0,
				);
				await expect(page.locator("#busy p")).toHaveCount(
					name === "Hide result" ? 0 : 1,
				);
				if (name === "Fold expression") await trace();
			}
			const lines = () =>
				page
					.locator("#busy code")
					.evaluate((el) =>
						Math.round(
							(el.offsetHeight - 16) /
								parseFloat(getComputedStyle(el).lineHeight),
						),
					);
			expect(await lines()).toBe(1);
			await page.setViewportSize({ width: 640, height: 900 });
			await expect(page.locator("#busy")).toHaveCSS("width", "270px");
			await measure("wrap", fork ? 4 : 3);
			expect(await lines()).toBeGreaterThan(1);
			await button("Fold expression").click();
			await measure("fold narrow", fork ? 4 : 3);
			await button("Expand expression").click();
			await measure("reopen narrow", fork ? 4 : 3);
			await trace();
			await page.setViewportSize({ width: 1200, height: 900 });
			await expect(page.locator("#busy")).toHaveCSS("width", "540px");
			await measure("restore", fork ? 4 : 3);
			expect(await lines()).toBe(1);
		}
		console.log(JSON.stringify({ renderer, samples }));
	});
}
