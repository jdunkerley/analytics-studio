import { createRouter } from "@tanstack/react-router";
import type { StudioContext } from "@/routes/__root";
import { routeTree } from "@/routeTree.gen";

export function createStudioRouter(context: StudioContext) {
	return createRouter({ routeTree, context });
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof createStudioRouter>;
	}
}
