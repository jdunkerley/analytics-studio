import {
	createStudioSession,
	readOnlySession,
	type StudioSession,
	type WorkflowClient,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import type { ComponentType } from "react";
import { openEnsoSession } from "./enso-session";
import type { ProjectControls } from "./features/workflow/open-project";
import {
	openStructured,
	StructuredFiles,
} from "./features/workflow/structured-project";
import { type Provider, providers } from "./projects";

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
	/** Start with Code open. */
	readonly showCode?: boolean;
	/** Reject with a message for the user. Whoever calls it closes the session. */
	open(signal: AbortSignal): Promise<StudioSession>;
	/** Newest Code known to be saved, to show if the project cannot open. Runs nothing. */
	lastConfirmed?(): WorkflowSnapshot | undefined;
	/** Controls for files that are not reached through `session.files`. Only Structured has
	 * them, until slice 11 of
	 * docs/superpowers/specs/2026-12-23-studio-session-design.md. */
	readonly controls?: ComponentType<ProjectControls>;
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
			showCode: true,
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
			controls: StructuredFiles,
		},
		...Object.values(providers).map(ensoProvider),
	];
}
