import { createRouter } from "@tanstack/react-router";
import { workflowQuery } from "@/features/workflow/workflow-query";
import type { StudioContext } from "@/routes/__root";
import { routeTree } from "@/routeTree.gen";
import { studioProviders } from "@/studio-providers";

export function createStudioRouter({
	client,
	queryClient,
}: Pick<StudioContext, "client" | "queryClient">) {
	const providers = studioProviders(client, () =>
		queryClient.ensureQueryData(workflowQuery(client)),
	);
	return createRouter({
		routeTree,
		context: { client, queryClient, providers },
	});
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof createStudioRouter>;
	}
}
