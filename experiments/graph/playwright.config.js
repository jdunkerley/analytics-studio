import { defineConfig } from "@playwright/test";
export default defineConfig({
	workers: 1,
	forbidOnly: !!process.env.CI,
	outputDir: "./test-results",
	use: { baseURL: "http://127.0.0.1:4186" },
	webServer: {
		command:
			"pnpm exec vite build && pnpm exec vite preview --host 127.0.0.1 --port 4186 --strictPort",
		url: "http://127.0.0.1:4186",
	},
});
