import {
	createStudioSession,
	readOnlySession,
	type StudioSession,
	type WorkflowClient,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { openEnsoSession } from "./enso-session";
import { type Provider, providers } from "./projects";
import { openStructured } from "./structured-files";

/** An entry of the File menu. The shell and the workspace treat every one the same. */
export interface StudioProvider {
	/** Names the entry and the project. No two are the same. */
	readonly label: string;
	/** What the header says about the project, beside its name. */
	readonly note?: string;
	/** What to say while it opens, if that is not just its name. */
	readonly opening?: string;
	/** The project stays loaded behind another one and keeps its undo history. Otherwise it
	 * closes when the user leaves it. */
	readonly stays?: boolean;
	/** Reject with a message for the user. Whoever calls it closes the session. */
	open(signal: AbortSignal): Promise<StudioSession>;
	/** Newest Code known to be saved, to show if the project cannot open. Runs nothing. */
	lastConfirmed?(): WorkflowSnapshot | undefined;
}

/** A project on the local Enso server, which opens one at a time. */
export const ensoProvider = (remote: Provider): StudioProvider => ({
	label: remote.label,
	note: "Temporary project",
	lastConfirmed: remote.lastConfirmed,
	open: async (signal) =>
		createStudioSession(await openEnsoSession(remote, signal)),
});

/** Every entry of the File menu, in order. The first one is open at the start. */
export function studioProviders(
	client: WorkflowClient,
	readWorkflow: () => Promise<WorkflowSnapshot>,
): readonly StudioProvider[] {
	return [
		{
			label: "Bike trips",
			note: "Read-only",
			stays: true,
			open: async () =>
				createStudioSession(
					readOnlySession(crypto.randomUUID(), await readWorkflow()),
				),
		},
		{
			label: "Filtered bike trips",
			opening: "Starting DuckDB and loading stations…",
			stays: true,
			async open() {
				try {
					if (!client.openSession) throw Error("Editing unavailable");
					return await client.openSession();
				} catch (cause) {
					throw Error("Could not start DuckDB.", { cause });
				}
			},
		},
		{
			label: "Structured graph",
			stays: true,
			open: openStructured,
		},
		...Object.values(providers).map(ensoProvider),
	];
}
