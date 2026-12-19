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

export interface Step {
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
