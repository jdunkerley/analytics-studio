import { expect, type Page } from "@playwright/test";

/** Run against a real engine and wait for the server to close the project afterwards. */
export async function withEnsoCleanup(
	page: Page,
	run: (page: Page) => Promise<void>,
) {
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
