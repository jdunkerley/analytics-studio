import type { WorkflowSession } from "./session";

export {
	type EvaluationAdapter,
	type SessionState,
	WorkflowSession,
} from "./session";

export type Preview =
	| {
			readonly kind: "table";
			readonly columns: readonly {
				readonly id: string;
				readonly label: string;
			}[];
			readonly rows: readonly {
				readonly id: string;
				readonly cells: readonly (string | number)[];
			}[];
	  }
	| { readonly kind: "scalar"; readonly value: string | number };

export interface StepEdit {
	readonly id: string;
	readonly name: string;
	/** Replacement literal in the adapter's syntax. */
	readonly value?: string;
}
export interface Step {
	/** Half-open UTF-16 offsets of expression in the submitted text, before normalization. */
	readonly range?: { readonly from: number; readonly to: number };
	/** The expression itself is a literal the graph can edit. */
	readonly editableValue?: boolean;
	readonly id: string;
	readonly name: string;
	readonly expression: string;
	readonly result: Preview;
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
