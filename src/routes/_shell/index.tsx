import { createFileRoute } from "@tanstack/react-router";
import { workflowQuery } from "@/features/workflow/workflow-query";
import { Workspace } from "@/features/workflow/workspace";

export const Route = createFileRoute("/_shell/")({
	loader: ({ context }) =>
		context.queryClient.ensureQueryData(workflowQuery(context.client)),
	component: Workspace,
	pendingComponent: () => <p role="status">Loading workflow…</p>,
	errorComponent: () => (
		<p role="alert">Could not load the workflow. Reload to try again.</p>
	),
});
