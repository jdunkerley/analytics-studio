import { createFileRoute } from "@tanstack/react-router";
import { Workflow } from "@/features/workflow/workflow";
import { workflowQuery } from "@/features/workflow/workflow-query";

export const Route = createFileRoute("/_shell/")({
	loader: ({ context }) =>
		context.queryClient.ensureQueryData(workflowQuery(context.client)),
	component: () => <Workflow snapshot={Route.useLoaderData()} />,
	pendingComponent: () => <p role="status">Loading workflow…</p>,
	errorComponent: () => (
		<p role="alert">Could not load the workflow. Reload to try again.</p>
	),
});
