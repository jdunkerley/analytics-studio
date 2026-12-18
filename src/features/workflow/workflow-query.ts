import type { WorkflowClient } from "@analytics-studio/sdk";
import { queryOptions } from "@tanstack/react-query";

export function workflowQuery(client: WorkflowClient) {
	return queryOptions({
		queryKey: ["workflow"],
		queryFn: () => client.readWorkflow(),
		staleTime: Infinity,
	});
}
