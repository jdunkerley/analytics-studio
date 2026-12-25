import {
	createStudioSession,
	type SourceDraftEditor,
	stepGraph,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { onTestFinished } from "vitest";
import { openEnsoSession } from "@/enso-session";
import type { Project } from "@/projects";

/** The Enso adapter over a client whose Code the test answers. The project only moves on
 * when the test says so. */
export async function openCode(
	snapshot: WorkflowSnapshot,
	revision: number,
	{
		applySource,
		consent = { authorized: true, authorize: () => true },
	}: SourceDraftEditor,
) {
	let confirmed = { snapshot, revision };
	let lose = () => {};
	const listeners = new Set<() => void>();
	const graph = () => {
		const { capabilities, ...rest } = stepGraph("code", confirmed.snapshot);
		return {
			...rest,
			revision: confirmed.revision,
			capabilities: { ...capabilities, editSource: true },
		};
	};
	const project: Pick<
		Project,
		| "readWorkflow"
		| "snapshot"
		| "readGraph"
		| "subscribe"
		| "consent"
		| "applySource"
		| "canUndo"
		| "canRedo"
		| "discovery"
		| "close"
	> = {
		readWorkflow: async () => confirmed.snapshot,
		snapshot: () => confirmed.snapshot,
		readGraph: graph,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		consent,
		applySource(source, base, sending) {
			sending?.();
			return applySource(source, base);
		},
		canUndo: false,
		canRedo: false,
		discovery: {
			discover: async () => ({ kind: "components", components: [] }),
		},
		close() {},
	};
	const core = await openEnsoSession({
		label: "Code",
		connect(onLost = () => {}) {
			lose = onLost;
			return project as Project;
		},
	});
	const session = createStudioSession(core);
	onTestFinished(() => session.close());
	return {
		session,
		lose: () => lose(),
		update(snapshot: WorkflowSnapshot, revision: number) {
			confirmed = { snapshot, revision };
			for (const listener of listeners) listener();
		},
	};
}
