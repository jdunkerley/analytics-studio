import { defineConfig } from "@playwright/test";
export default defineConfig({
	forbidOnly: !!process.env.CI,
	workers: 1,
	use: { baseURL: "http://127.0.0.1:4184" },
	webServer: {
		command:
			"pnpm exec vite build && pnpm exec vite preview --host 127.0.0.1 --port 4184 --strictPort",
		url: "http://127.0.0.1:4184",
	},
});
