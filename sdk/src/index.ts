export * from "./arguments";
export * from "./calls";
export { createStudioSession } from "./create-studio-session";
export * from "./discovery";
export { DraftSession, type ObservableEditor, SourceConflict } from "./draft";
export * from "./edits";
export * from "./graph";
export { type CallBackend, IncompleteCalls } from "./incomplete-calls";
export { readOnlySession } from "./read-only-session";
export {
	type GraphExecution,
	type GraphResults,
	type OutputResult,
	resultFor,
	snapshotResults,
	stepResults,
} from "./results";
export * from "./search";
export { sourceSession } from "./source-session";
export { stepGraph } from "./step-graph";
export { StructuredGraph } from "./structured";
export { structuredSession } from "./structured-session";
export * from "./studio-session";
export { notifySubscribers } from "./subscribers";

import type { TablePreview } from "./table";

export {
	type Cell,
	type Column,
	type ColumnProfile,
	type Row,
	type TablePreview,
	tablePreview,
} from "./table";

import type { EvaluationState, WorkflowSession } from "./session";

export {
	type EvaluationAdapter,
	type EvaluationState,
	WorkflowSession,
} from "./session";

export type Preview =
	TablePreview | { readonly kind: "scalar"; readonly value: string | number };

/** Explicitly apply a draft against the revision where editing began. */
export interface SourceDraftEditor {
	readonly consent?: { readonly authorized: boolean; authorize(): boolean };
	applySource(
		source: string,
		baseRevision: number,
	): Promise<Pick<EvaluationState, "revision" | "snapshot">>;
}

export interface ConnectionTarget {
	readonly stepId: string;
	readonly argument: string;
}
export interface Connection {
	readonly producer: string;
	/** For a move the adapter must keep the previous input satisfied. */
	readonly from?: ConnectionTarget;
	readonly to: ConnectionTarget;
}

export type StreamEdit =
	| {
			readonly kind: "insert";
			readonly argument: string;
			readonly value: string;
	  }
	| { readonly kind: "remove"; readonly replacement: string };
export interface StepEdit {
	/** A replacement for a single expression, when explicitly supported. */
	readonly expression?: string;
	readonly stream?: StreamEdit;
	readonly reconnect?: { readonly argument: string } & InputSource;
	readonly id: string;
	readonly name: string;
	/** Replacement literal in the adapter's syntax. */
	readonly value?: string;
}
/** Optional display metadata shared by append and insertion choices. */
export interface ComponentInfo {
	/** Display identity for equally named components. Use key for commands. */
	readonly qualifiedName?: string;
	readonly receiverType?: string;
	/** Plain text. Never interpret adapter documentation as HTML. */
	readonly documentation?: string;
	/** Explain why a discoverable operation cannot currently be configured. */
	readonly unavailable?: string;
	/** Stable favourites key shared across producers and insertion choices. */
	readonly key: string;
	/** Display name of the group in the component browser. */
	readonly category: string;
	/** Adapter-formatted call signature for the compact preview. */
	readonly compactSignature?: string;
	/** Stable identity when group labels overlap between libraries. */
	readonly groupId?: string;
	/** Ascending group position from the discovery service. */
	readonly groupOrder?: number;
	/** Ascending rank in Suggested. Omit for unranked entries. */
	readonly suggestedRank?: number;
	/** Additional search terms for this component. */
	readonly aliases: readonly string[];
	/** Short description of the output shown before configuration. */
	readonly result: string;
}

export interface Step {
	/** A required input is missing here or upstream. Do not display a result. */
	readonly blocked?: boolean;
	readonly insert?: {
		readonly component?: ComponentInfo;
		readonly argument: string;
		readonly label: string;
		/** Display name of the parameter configured on the inserted step. */
		readonly parameterLabel?: string;
		readonly defaultValue: string;
	};
	/** Empty when no safe replacement exists. */
	readonly replacements?: readonly string[];
	readonly bindings?: readonly InputBinding[];
	/** Half-open UTF-16 offsets of expression in the submitted text, before normalization. */
	readonly range?: { readonly from: number; readonly to: number };
	/** The expression itself is a literal the graph can edit. */
	readonly editableValue?: boolean;
	readonly editableExpression?: boolean;
	/** The incoming wire replaces the receiver prefix on a collapsed member call. */
	readonly member?: { readonly argument: string; readonly call: string };
	readonly id: string;
	readonly name: string;
	readonly expression: string;
	readonly result: Preview;
}
export type InputSource =
	| { readonly stepId: string; readonly literal?: never }
	| { readonly literal: string; readonly stepId?: never };
export type InputBinding = InputSource & {
	/** UTF-16 offset of the producer name in the full expression, when available. */
	readonly offset?: number;
	readonly argument: string;
	readonly kind: "table" | "scalar";
};

export interface Operation {
	readonly component?: ComponentInfo;
	/** Stable identifier unique across the adapter's operation and producer pairs. */
	readonly id: string;
	readonly label: string;
	readonly name: string;
	readonly producer?: string;
	/** Adapter defaults used to append a declaration in Code. */
	readonly defaults?: readonly string[];
	readonly arguments: import("./discovery").ComponentDescriptor["arguments"];
	validate(name: string, values: readonly string[]): string | undefined;
	/** Append one declaration, validating names and arguments in the adapter. */
	append(name: string, values: readonly string[]): string;
}
export interface TableImport {
	readonly columns: readonly { label: string; type: string }[];
	readonly rows: readonly import("./table").Row[];
	readonly note?: string;
	open(): Promise<WorkflowSession>;
}
export interface ProjectFiles {
	csv?(text: string): TableImport;
	paste?(text: string): TableImport;
	create?(): Promise<WorkflowSession>;
	readonly inputLabel: string;
	serialize(source: string, includeData: boolean): string;
	/** Validate before replacing anything. Only explicitly selected input text is supplied. */
	prepare(text: string): {
		readonly missingInput?: string;
		csv?(text: string): TableImport;
		paste?(text: string): TableImport;
		open(input?: string): Promise<WorkflowSession>;
	};
}

export interface WorkflowSnapshot {
	readonly steps: readonly Step[];
	readonly source: string;
	readonly logs: readonly string[];
}

/** A minimal read boundary. Implementations own transport and source syntax. */
export interface WorkflowClient {
	readWorkflow(): Promise<WorkflowSnapshot>;
	openSession?(): Promise<WorkflowSession>;
}
