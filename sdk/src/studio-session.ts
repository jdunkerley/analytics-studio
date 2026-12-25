import type { CallDraft } from "./calls";
import type {
	ComponentDescriptor,
	ControlRequest,
	ControlResult,
	DiscoveryRequest,
	DiscoveryResult,
	GraphDiscovery,
	TargetChoice,
} from "./discovery";
import type { ArgumentFile, EditPreview, EditResult, GraphEdit } from "./edits";
import type { GraphSnapshot, PortRef } from "./graph";
import type { WorkflowSnapshot } from "./index";
import type { GraphResults } from "./results";
import type { Row } from "./table";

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
/** Text to add to the end of the confirmed source. */
export interface SourceCompletion {
	readonly label: string;
	readonly append: string;
}
/** UTF-16 offsets in the confirmed source, before any normalization. */
export interface SourceSelection {
	readonly from: number;
	readonly to: number;
}
export interface SourceDrafts {
	/** Milliseconds without typing before the editor submits. */
	readonly submitDelay: number;
	/** Replace the draft text. Never runs code. */
	change(source: string): void;
	/** Run and commit the draft. Follow `state.draft` rather than the result: a draft
	 * can remain after `committed`, and becomes `editing` when it can be submitted.
	 * `confirm` lists the names that would move to other steps. Pass that list back as
	 * `confirmRenames` to approve it. A draft with any other list asks again.
	 * Text whose evaluation was refused must stay as `invalid`, not as `editing`, because an
	 * editor submits every new `editing` draft and would send the same text for ever. A
	 * submission can also be `rejected` because nothing was sent, as after a lost connection.
	 * Then the draft may stay as it was. */
	submit(options?: {
		readonly confirmRenames?: readonly Rename[];
	}): Promise<SourceResult>;
	/** Drop the draft. A run that cannot be abandoned keeps its own text until it ends,
	 * and a conflict that only reopening can resolve stays. */
	discard(): void;
	/** What can be added for a selection in the confirmed source. Nothing while `canEdit`
	 * is false. */
	complete?(selection: SourceSelection): readonly SourceCompletion[];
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
	/** Changes when live choices have to be asked for again. It can change without a new
	 * revision. Present only when the session has `controls`. */
	readonly controlVersion?: string;
	readonly history: {
		readonly position: number;
		readonly canUndo: boolean;
		readonly canRedo: boolean;
	};
}

/** A table read from text, before anything is replaced. */
export interface TableImport {
	readonly columns: readonly { label: string; type: string }[];
	readonly rows: readonly Row[];
	readonly note?: string;
	open(): Promise<StudioSession>;
}
/** A project file that was read and found valid. */
export interface PreparedProject {
	/** Data that the file leaves out and the user has to supply. */
	readonly missingInput?: string;
	csv?(text: string): TableImport;
	paste?(text: string): TableImport;
	/** Pass the text of the missing input, if there is one. */
	open(input?: string): Promise<StudioSession>;
}
/** How a project is saved, opened and replaced. Whatever opens a session here hands it over
 * to the caller, who closes it. */
export interface SessionFiles {
	/** Where the browser keeps the project. */
	readonly storageKey: string;
	/** Name of an exported file. */
	readonly fileName: string;
	/** Describes the data that an export can include. Absent if there is none to choose. */
	readonly dataLabel?: string;
	/** What an export without that data keeps and leaves out, in words. Shown beside the choice. */
	readonly dataNote?: string;
	/** Text to show in the empty field for a pasted table. */
	readonly pasteExample?: string;
	/** The confirmed project as text. */
	serialize(options?: { readonly includeData?: boolean }): string;
	/** Validate before replacing anything. Throws if the text is not such a project. */
	prepare(text: string): PreparedProject;
	/** Start an empty project. */
	create?(): Promise<StudioSession>;
	/** Start a project from a table. */
	csv?(text: string): TableImport;
	paste?(text: string): TableImport;
}

/** What a backend implements. Expected outcomes resolve as results and never throw. */
export interface SessionCore {
	/** Returns the same object until something changes. */
	read(): SessionState;
	subscribe(listener: () => void): () => void;
	/** Answers `conflict` for another revision, and while `canEdit` is false for a pending
	 * write or a draft, because nothing could be done with the answer. After a lost
	 * connection it answers `unavailable` with the reason. Ask again once `canEdit` is true.
	 * May reject when the backend does not answer. The session publishes `lost` first only
	 * if that ended it. Otherwise it stays open and the query can be sent again. */
	discover(request: DiscoveryRequest): Promise<DiscoveryResult>;
	preview(edit: GraphEdit): Promise<EditPreview>;
	/** Refuses whatever `preview` refuses, for the same reason, and sends nothing. */
	commit(edit: GraphEdit): Promise<EditResult>;
	undo(): Promise<EditResult>;
	redo(): Promise<EditResult>;
	readonly source?: SourceDrafts;
	/** Present when committing runs code the user wrote. */
	readonly consent?: {
		/** Ask the user unless they have already agreed. The answer appears in the state. */
		authorize(): boolean;
	};
	/** Look up live choices for the arguments of a card. This can run the user's code, so
	 * ask on a user action, or unprompted unless `read().authorized` is false. May reject
	 * like `discover`, and when the caller aborts it. */
	controls?(
		request: ControlRequest,
		signal?: Parameters<NonNullable<GraphDiscovery["controls"]>>[1],
	): Promise<ControlResult>;
	/** Map a nested editor from `controls` to a form. Runs nothing. */
	argumentForm?: GraphDiscovery["argumentForm"];
	/** Present when the project can be saved and opened. */
	readonly files?: SessionFiles;
	close(): void;
}

/** Cards with arguments, and the values that are not confirmed yet. */
export interface CallState {
	/** Every card with arguments. Confirmed cards come first and waiting calls last. */
	readonly cards: readonly CallDraft[];
	/** The cards whose values are not confirmed: incomplete, queued, running or refused. */
	readonly drafts: readonly CallDraft[];
	/** Calls that undo or a discard took away. Redo returns the last one. */
	readonly removed: readonly CallDraft[];
	/** The card whose edit is running. */
	readonly pending?: string;
	/** Nodes that calls created here, with the live choices each was created from. */
	readonly created: ReadonlyMap<string, CallDraft["liveChoices"]>;
}

/** Edit the arguments of a card, whether or not it is complete enough to run. An
 * action does nothing while `canEdit` is false or another call is running. */
export interface CallActions {
	/** Add a call to the output that the component names, if any. It runs at once if nothing
	 * is missing. Resolves with its card: the node that was created, or the call that still
	 * waits or was refused. */
	start(component: ComponentDescriptor): Promise<string>;
	/** Set one argument, and run the call if it is complete. Pass a file for an argument
	 * that takes one. `live` marks a value taken from choices that the backend looked up.
	 * Resolves like `start`. The card explains a value that the argument does not offer. */
	change(
		id: string,
		argument: number,
		value: string | ArgumentFile["file"],
		options?: { readonly live?: boolean },
	): Promise<string>;
	/** Rename a waiting call. */
	rename(id: string, name: string): Promise<string>;
	/** Escape on a refused value. Returns the restored value, if any. */
	cancelArgument(id: string, argument: number): string | undefined;
	discard(id: string): void;
	/** Argument slots that accept this output, including those on waiting calls. */
	targets(producer: PortRef): readonly TargetChoice[];
	/** Keep calls that are already queued from running while the user builds something that
	 * a run would interrupt. A complete `start` or `change` still runs at once. Returns a
	 * function that ends this hold. Queued calls run once every hold has ended. Pass
	 * `resume: false` when the view that held them goes away, because leaving a project must
	 * not run anything. */
	hold(): (options?: { readonly resume?: boolean }) => void;
}

export interface StudioState extends SessionState {
	readonly calls: CallState;
}
/** What the user interface sees. It adds incomplete calls, which behave the same on
 * every backend, and orders undo and redo between them and confirmed edits. */
export interface StudioSession extends SessionCore {
	read(): StudioState;
	readonly calls: CallActions;
	/** Give up all work that is not confirmed: Code, and calls that wait, were refused or
	 * could still be redone. Confirmed edits and their history stay. For a user who agreed to
	 * it on leaving the project. An edit or history step that is already running goes on: it
	 * is confirmed if it succeeds, and a call that is refused comes back with the reason.
	 * `source.discard` says what becomes of Code that is running. */
	discard(): void;
}

/** The only rule for whether a new graph edit can be submitted. */
export function canEdit(
	state: Pick<SessionState, "connection" | "pending" | "draft">,
): boolean {
	return state.connection === "open" && !state.pending && !state.draft;
}
