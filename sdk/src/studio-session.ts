import type { DiscoveryRequest, DiscoveryResult } from "./discovery";
import type { EditPreview, EditResult, GraphEdit } from "./edits";
import type { GraphSnapshot } from "./graph";
import type { WorkflowSnapshot } from "./index";
import type { GraphResults } from "./results";

/** Absent means unsupported, so hide the control. A reason means not now. */
export type Availability = true | { readonly unavailable: string };

/** What the user can do. Never add a flag that identifies a backend or its timing. */
export interface SessionCapabilities {
	readonly code: "none" | "read" | "draft";
	readonly execution: boolean;
	readonly history: boolean;
	readonly createSource?: Availability;
	readonly append?: Availability;
	readonly configure?: Availability;
	readonly rename?: Availability;
	readonly setExpression?: Availability;
	readonly connect?: Availability;
	readonly insert?: Availability;
	readonly bypass?: Availability;
	readonly move?: Availability;
	readonly delete?: Availability;
}

export interface StepDiagnostic {
	readonly nodeId: string;
	readonly message: string;
}
export interface SourceDraft {
	readonly source: string;
	readonly baseRevision: number;
	readonly status: "editing" | "pending" | "invalid" | "conflict";
	readonly diagnostic?: string;
}
export interface Rename {
	readonly from?: string;
	readonly to?: string;
}
export type SourceResult =
	| EditResult
	| { readonly status: "superseded" }
	| { readonly status: "confirm"; readonly renames: readonly Rename[] };
export interface SourceCompletion {
	readonly label: string;
	readonly append: string;
}
export interface SourceDrafts {
	/** Milliseconds without typing before the editor submits. */
	readonly submitDelay: number;
	/** Replace the draft text. Never runs code. */
	change(source: string): void;
	/** Run and commit the draft. Follow `state.draft` rather than the result: a draft
	 * can remain after `committed`, and becomes `editing` when it can be submitted. */
	submit(options?: {
		readonly confirmRenames?: boolean;
	}): Promise<SourceResult>;
	/** Drop the draft. A run that cannot be abandoned keeps its own text until it ends,
	 * and a conflict that only reopening can resolve stays. */
	discard(): void;
	complete?(selection: {
		readonly from: number;
		readonly to: number;
	}): readonly SourceCompletion[];
}

export interface SessionState {
	/** Last confirmed graph. Stays readable during drafts, writes and disconnects.
	 * Keeps its identity until the revision or its control metadata changes. */
	readonly graph: GraphSnapshot;
	readonly capabilities: SessionCapabilities;
	/** Confirmed source and its steps. Absent when the project has no source. */
	readonly document?: WorkflowSnapshot;
	/** Results for this graph revision only. */
	readonly results?: GraphResults;
	/** Why steps of the confirmed document have no result. Never about a draft.
	 * Absent or empty unless the backend commits edits whose evaluation failed. */
	readonly diagnostics?: readonly StepDiagnostic[];
	readonly logs: readonly string[];
	/** Unconfirmed Code. Its presence blocks graph edits. */
	readonly draft?: SourceDraft;
	/** The graph edit or history step in progress. Code reports through draft.status. */
	readonly pending?: {
		readonly kind: "edit" | "history";
		readonly nodeId?: string;
	};
	readonly connection: "open" | "lost" | "closed";
	/** Whether the user has agreed to run code. Present only when the session has consent. */
	readonly authorized?: boolean;
	readonly history: {
		readonly position: number;
		readonly canUndo: boolean;
		readonly canRedo: boolean;
	};
}

/** What a backend implements. Expected outcomes resolve as results and never throw. */
export interface SessionCore {
	/** Returns the same object until something changes. */
	read(): SessionState;
	subscribe(listener: () => void): () => void;
	/** May reject when the backend does not answer. The session publishes `lost` first only
	 * if that ended it. Otherwise it stays open and the query can be sent again. */
	discover(request: DiscoveryRequest): Promise<DiscoveryResult>;
	preview(edit: GraphEdit): Promise<EditPreview>;
	commit(edit: GraphEdit): Promise<EditResult>;
	undo(): Promise<EditResult>;
	redo(): Promise<EditResult>;
	readonly source?: SourceDrafts;
	/** Present when committing runs code the user wrote. */
	readonly consent?: {
		/** Ask the user unless they have already agreed. The answer appears in the state. */
		authorize(): boolean;
	};
	close(): void;
}

/** The only rule for whether a new graph edit can be submitted. */
export function canEdit(state: SessionState): boolean {
	return state.connection === "open" && !state.pending && !state.draft;
}
