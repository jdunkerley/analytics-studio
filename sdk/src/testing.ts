import type { WorkflowClient, WorkflowSnapshot } from "./index";

/** Resolve reads by request index to exercise out-of-order delivery without timers. */
export function controlledClient() {
	const requests: Array<(snapshot: WorkflowSnapshot) => void> = [];
	const client: WorkflowClient = {
		readWorkflow: () => new Promise((resolve) => requests.push(resolve)),
	};
	return { client, requests };
}
