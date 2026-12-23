import { defineConfig } from "@playwright/test";

const editing =
	process.env.STUDIO_ENSO_EDIT === "1" &&
	!!process.env.ENSO_BIN &&
	!!process.env.ENSO_IDE_ROOT;
const baseURL = editing ? "http://127.0.0.1:4174" : "http://127.0.0.1:4173";
export default defineConfig({
	testDir: "./e2e",
	forbidOnly: !!process.env.CI,
	use: { baseURL },
	webServer: {
		// Vite 8's dev lock also covers other ports. Keep interactive Studio open.
		command: editing
			? "pnpm exec vite --host 127.0.0.1 --port 4174 --strictPort --bypass-lock"
			: "pnpm build && pnpm preview --host 127.0.0.1 --port 4173 --strictPort",
		url: baseURL,
	},
});
