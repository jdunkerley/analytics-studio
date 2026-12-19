import type { TablePreview } from "./table";

export {
	type Cell,
	type Column,
	type ColumnProfile,
	type Row,
	type TablePreview,
	tablePreview,
} from "./table";

import type { WorkflowSession } from "./session";

export {
	type EvaluationAdapter,
	type SessionState,
	WorkflowSession,
} from "./session";

export type Preview =
	TablePreview | { readonly kind: "scalar"; readonly value: string | number };

export interface StepEdit {
	readonly reconnect?: { readonly argument: string } & InputSource;
	readonly id: string;
	readonly name: string;
	/** Replacement literal in the adapter's syntax. */
	readonly value?: string;
}
export interface Step {
	readonly bindings?: readonly InputBinding[];
	/** Half-open UTF-16 offsets of expression in the submitted text, before normalization. */
	readonly range?: { readonly from: number; readonly to: number };
	/** The expression itself is a literal the graph can edit. */
	readonly editableValue?: boolean;
	readonly id: string;
	readonly name: string;
	readonly expression: string;
	readonly result: Preview;
}
export type InputSource =
	| { readonly stepId: string; readonly literal?: never }
	| { readonly literal: string; readonly stepId?: never };
export type InputBinding = InputSource & {
	readonly argument: string;
	readonly kind: "table" | "scalar";
};

export interface Operation {
	/** Stable identifier unique across the adapter's operation and producer pairs. */
	readonly id: string;
	readonly label: string;
	readonly name: string;
	readonly producer?: string;
	readonly arguments: readonly {
		readonly label: string;
		readonly choices: readonly string[];
		readonly literal?: boolean;
	}[];
	validate(name: string, values: readonly string[]): string | undefined;
	/** Append one declaration, validating names and arguments in the adapter. */
	append(name: string, values: readonly string[]): string;
}
export interface ProjectFiles {
	create?(): Promise<WorkflowSession>;
	readonly inputLabel: string;
	serialize(source: string, includeData: boolean): string;
	/** Validate before replacing anything. Only explicitly selected input text is supplied. */
	prepare(text: string): {
		readonly missingInput?: string;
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
