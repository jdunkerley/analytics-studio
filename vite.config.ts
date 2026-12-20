import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import tailwind from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import type { PreviewServer, ViteDevServer } from "vite";
import { defineConfig } from "vitest/config";

const local = Boolean(process.env.ENSO_BIN && process.env.ENSO_IDE_ROOT);
async function configure(server: PreviewServer | ViteDevServer) {
	const modulePath = pathToFileURL(resolve("server/enso/project.mjs")).href;
	const api = (await import(modulePath)).routes();
	server.middlewares.use("/api/studio", api);
	server.httpServer?.once("close", () => void api.close().catch(() => {}));
}

export default defineConfig({
	define: { "import.meta.env.STUDIO_LOCAL": JSON.stringify(local) },
	plugins: [
		local && {
			name: "studio-local",
			configureServer: configure,
			configurePreviewServer: configure,
		},
		tanstackRouter({ target: "react", autoCodeSplitting: true }),
		react(),
		tailwind(),
	],
	resolve: { tsconfigPaths: true },
	test: {
		environment: "jsdom",
		include: ["src/**/*.test.{ts,tsx}"],
		setupFiles: ["./src/test/setup.ts"],
	},
});
