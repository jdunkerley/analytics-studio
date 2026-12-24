import { expect, type Page, test } from "@playwright/test";

const examples = ["Bike trips", "Filtered bike trips", "Structured graph"];
async function listed(page: Page) {
	await page.goto("/");
	await page.getByLabel("File", { exact: true }).click();
	const entries = page.locator(".example-list button");
	await expect(entries.first()).toBeVisible();
	return entries.allTextContents();
}

test("the ordinary build has no Enso entry", async ({ page }) => {
	test.skip(
		!!process.env.ENSO_BIN && !!process.env.ENSO_IDE_ROOT,
		"A build with an engine lists its projects.",
	);
	const scripts: Promise<string>[] = [];
	page.on("response", (response) => {
		if (/\.js$/.test(response.url())) scripts.push(response.text());
	});
	expect(await listed(page)).toEqual(examples);
	const code = (await Promise.all(scripts)).join("\n");
	expect(code).toContain("Filtered bike trips");
	expect(code).not.toContain("Enso tables");
});

test("the client build adds the Enso entry without a server or a blank project", {
	tag: "@enso-double",
}, async ({ page, request }) => {
	expect(await listed(page)).toEqual([...examples, "Enso tables"]);
	// The preview server answers an unknown path with the page itself.
	const reply = await request.post("/api/studio/open", { data: {} });
	expect(reply.headers()["content-type"] ?? "").not.toContain("json");
});
