import { defineConfig } from "@playwright/test";
export default defineConfig({
	workers: 1,
	outputDir: "./test-results",
	forbidOnly: !!process.env.CI,
	use: {
		baseURL: "http://127.0.0.1:4185",
	},
	webServer: {
		command:
			"pnpm exec vite build && pnpm exec vite preview --host 127.0.0.1 --port 4185 --strictPort",
		url: "http://127.0.0.1:4185",
	},
});
