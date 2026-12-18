import type { WorkflowClient } from "@analytics-studio/sdk";
import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";

export interface StudioContext {
	client: WorkflowClient;
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<StudioContext>()({
	component: Outlet,
});
