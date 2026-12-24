import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import tailwind from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import type { PreviewServer, ViteDevServer } from "vite";
import { defineConfig } from "vitest/config";

const local = Boolean(process.env.ENSO_BIN && process.env.ENSO_IDE_ROOT);
// Tests can list Enso tables under File and answer /api/studio themselves.
const client = process.env.STUDIO_ENSO_CLIENT === "1";
const editEnabled = (host: unknown) =>
	process.env.STUDIO_ENSO_EDIT === "1" && host === "127.0.0.1";
function localProjectPlugin(): import("vite").Plugin {
	let shutdown: (() => Promise<void>) | undefined;
	async function configure(
		server: PreviewServer | ViteDevServer,
		editable = false,
	) {
		const modulePath = pathToFileURL(resolve("server/enso/project.mjs")).href;
		const api = (await import(modulePath)).routes(editable);
		server.middlewares.use("/api/studio", api);
		shutdown = () => api.close();
	}
	async function close() {
		try {
			await shutdown?.();
		} catch (error) {
			console.error(
				"Studio project cleanup failed",
				error instanceof Error ? error.name : "Unknown error",
			);
			throw error;
		}
	}
	return {
		name: "studio-local",
		config(config, env) {
			return {
				define: {
					"import.meta.env.STUDIO_BLANK": JSON.stringify(
						env.command === "serve" &&
							!env.isPreview &&
							editEnabled(config.server?.host),
					),
				},
			};
		},
		configureServer: (server: ViteDevServer) =>
			configure(server, editEnabled(server.config?.server.host)),
		configurePreviewServer: (server: PreviewServer) => configure(server),
		closeServer: close,
		closePreviewServer: close,
	};
}

// That client has no server, so it must never end up in a build that people use.
const clientGuard: import("vite").Plugin = {
	name: "studio-client",
	configResolved({ command, root, build }) {
		if (
			process.env.STUDIO_ENSO_CLIENT === "1" &&
			command === "build" &&
			!resolve(root, build.outDir).startsWith(
				resolve(root, ".playwright") + sep,
			)
		)
			throw Error(
				"STUDIO_ENSO_CLIENT is only for tests. Build into .playwright.",
			);
	},
};

export default defineConfig({
	define: { "import.meta.env.STUDIO_LOCAL": JSON.stringify(local || client) },
	plugins: [
		local && localProjectPlugin(),
		clientGuard,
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
