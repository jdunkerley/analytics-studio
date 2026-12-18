import { expect, test } from "@playwright/test";
import { fixture, Session } from "./model";

for (const model of ["source", "structure"] as const) {
	test(`${model} preserves identity and refuses ambiguous edits`, () => {
		const padded = new Session(model, fixture.replace("200", "0200"));
		padded.edit(200, "limit");
		expect(padded.source).toContain("limit  =  0200");
		const doc = new Session(model);
		doc.edit(160, "limit");
		const renamed = fixture
			.replace("minimum  =  200", "limit  =  160")
			.replace("at_least=minimum", "at_least=limit");
		expect(doc.source).toBe(renamed);
		const lines = renamed.split("\n");
		const moved = [
			...lines.slice(2, 4),
			...lines.slice(0, 2),
			...lines.slice(4),
		].join("\n");
		doc.swapInputs();
		expect(doc.source).toBe(moved);
		if (model === "structure")
			expect(() =>
				Session.reopen(
					model,
					doc.save().replace('"id":"minimum"', '"id":"changed"'),
				),
			).toThrow("Inconsistent");
		expect(doc.steps.map((s) => s.id)).toEqual([
			"minimum",
			"stations",
			"busy",
			"total",
		]);
		expect(() => doc.edit(200, "stations")).toThrow();
		expect(() => doc.apply(`${moved}other = 2`)).toThrow();
		expect(doc.source).toBe(moved);
		const restored = Session.reopen(model, doc.save());
		expect(restored.steps).toEqual(doc.steps);
		expect(restored.source).toBe(moved);
		doc.undo();
		expect(doc.source).toBe(renamed);
		doc.redo();
		expect(doc.source).toBe(moved);
	});
	for (const editor of ["codemirror", "monaco"]) {
		test(`${model} / ${editor}`, async ({ page }) => {
			const errors: string[] = [];
			page.on("pageerror", (error) => errors.push(error.message));
			await page.goto(`/?model=${model}&editor=${editor}`);
			const output = page.locator("output");
			const read = () =>
				page.evaluate(() =>
					(
						window as unknown as Window & { readSource: () => string }
					).readSource(),
				);
			const markers = () =>
				page.evaluate(() =>
					(window as unknown as { markerLines: () => number[] }).markerLines(),
				);
			const click = (id: string) => page.locator(`#${id}`).click();
			await expect(output).toHaveText("Applied total 596");
			console.log(
				model,
				editor,
				await page.locator("body").getAttribute("data-ready"),
			);
			await expect(
				page.getByRole("textbox", { name: "Workflow code" }),
			).toBeAttached();
			await click("fold");
			await page.locator("#minimum").fill("160");
			await page.locator("#name").fill("limit");
			await click("edit");
			await expect(output).toHaveText("Applied total 757");
			await expect(page.locator("#filter")).toBeEmpty();
			const renamed = fixture
				.replace("minimum  =  200", "limit  =  160")
				.replace("at_least=minimum", "at_least=limit");
			expect(await read()).toBe(renamed);
			await click("select");
			await page.keyboard.press("Backspace");
			await expect(output).toContainText("Stale · line 6");
			await expect.poll(markers).toEqual([6]);
			await expect(page.locator("#edit")).toBeDisabled();
			await click("fold");
			await expect(page.locator("#filter")).toContainText("at_least=limit");
			await page.locator("#code").click();
			await page.keyboard.press("ControlOrMeta+z");
			await expect.poll(read).toBe(renamed);
			await expect.poll(markers).toEqual([]);
			await click("select");
			await page.keyboard.insertText("limit  =  300  # inclusive");
			await expect(output).toHaveText("Draft total 384");
			const applied = renamed.replace("limit  =  160", "limit  =  300");
			await click("apply");
			expect(await read()).toBe(applied);
			await expect(output).toHaveText("Applied total 384");
			await click("undo");
			await expect(output).toHaveText("Applied total 757");
			expect(await read()).toBe(renamed);
			await click("redo");
			await expect(output).toHaveText("Applied total 384");
			expect(await read()).toBe(applied);
			const lines = applied.split("\n");
			const moved = [
				...lines.slice(2, 4),
				...lines.slice(0, 2),
				...lines.slice(4),
			].join("\n");
			await click("select");
			await page.keyboard.press("ControlOrMeta+a");
			await page.keyboard.insertText(moved);
			await expect.poll(read).toBe(moved);
			await click("apply");
			await click("fold");
			await click("reload");
			await expect(page.locator("#filter")).toBeVisible();
			expect(await read()).toBe(moved);
			await expect(output).toHaveText("Applied total 384");
			await click("select");
			await page.keyboard.insertText("sta");
			await page.keyboard.press("Control+Space");
			await expect(page.getByRole("listbox").first()).toBeVisible();
			await page.keyboard.press("Enter");
			await expect.poll(read).toContain("stations\n# bike");
			await click("discard");
			expect(await read()).toBe(moved);
			expect(errors).toEqual([]);
		});
	}
}
