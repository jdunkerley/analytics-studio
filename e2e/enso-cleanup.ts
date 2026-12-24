import { test as base, expect } from "@playwright/test";

/**
 * Wait for the server to close the test's Enso project. One project can be open at a
 * time, so one that is left open refuses every later test. This is a fixture because
 * its teardown also runs, with its own time limit, after a test has timed out.
 */
export const test = base.extend<{ closesProject: undefined }>({
	closesProject: [
		async ({ page }, use, info) => {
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
			await use(undefined);
			if (!owned || page.isClosed()) return;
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
				if (info.status === info.expectedStatus) throw error;
				console.warn(
					"Project cleanup also failed after the live editing failure. The server still holds the project, so it will refuse later tests.",
				);
			}
		},
		{ auto: true, timeout: 45000 },
	],
});
