import { defineConfig } from "@playwright/test";

const editing =
	process.env.STUDIO_ENSO_EDIT === "1" &&
	!!process.env.ENSO_BIN &&
	!!process.env.ENSO_IDE_ROOT;
const local = (port: number) => `http://127.0.0.1:${port}`;
const preview = (port: number) =>
	`pnpm preview --host 127.0.0.1 --port ${port} --strictPort`;
// Biome and git ignore a folder with this name.
const clientBuild = ".playwright/enso-client/dist";
// These tests need the build that has an Enso entry and no Enso server.
const client = /@enso-double/;

export default defineConfig({
	testDir: "./e2e",
	forbidOnly: !!process.env.CI,
	projects: editing
		? [
				{
					name: "engine",
					use: { baseURL: local(4174) },
					// This server has a real Enso project, so nothing stands in for it.
					grepInvert: client,
				},
			]
		: [
				{
					name: "studio",
					use: { baseURL: local(4173) },
					grepInvert: client,
				},
				{
					name: "enso-double",
					use: { baseURL: local(4175) },
					grep: client,
				},
			],
	webServer: editing
		? {
				// Vite 8's dev lock also covers other ports. Keep interactive Studio open.
				command:
					"pnpm exec vite --host 127.0.0.1 --port 4174 --strictPort --bypass-lock",
				url: local(4174),
			}
		: [
				{
					command: `pnpm build && ${preview(4173)}`,
					url: local(4173),
				},
				{
					// Vite allows one preview per project unless told that another is intended.
					command: `pnpm build --outDir ${clientBuild} && ${preview(4175)} --outDir ${clientBuild} --bypass-lock`,
					url: local(4175),
					// Even on a machine with an engine, only the double answers here.
					env: {
						STUDIO_ENSO_CLIENT: "1",
						ENSO_BIN: "",
						ENSO_IDE_ROOT: "",
						STUDIO_ENSO_EDIT: "",
					},
				},
			],
});
