import type { WorkflowClient } from "@analytics-studio/sdk";
import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import type { StudioProvider } from "@/studio-providers";

export interface StudioContext {
	client: WorkflowClient;
	queryClient: QueryClient;
	/** The entries of the File menu. */
	providers: readonly StudioProvider[];
}

export const Route = createRootRouteWithContext<StudioContext>()({
	component: Outlet,
});
