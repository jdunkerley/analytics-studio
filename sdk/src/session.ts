import type { WorkflowSnapshot } from "./index";

export interface EvaluationAdapter {
	/** Adapters may normalize source. The session preserves the submitted text. */
	evaluate(source: string): Promise<WorkflowSnapshot>;
	close(): void;
}
export interface SessionState {
	readonly revision: number;
	readonly source: string;
	readonly snapshot: WorkflowSnapshot;
	/** Latest completed evaluation, independent of the restored preview. */
	readonly logs: readonly string[];
	readonly status: "applied" | "pending" | "draft" | "invalid";
	readonly diagnostic?: string;
}

/** Each input supersedes every outstanding reply, including errors. */
export class WorkflowSession {
	private applied: WorkflowSnapshot;
	private state: SessionState;
	private listeners = new Set<() => void>();
	private closed = false;
	constructor(
		initial: WorkflowSnapshot,
		private readonly adapter: EvaluationAdapter,
	) {
		this.applied = initial;
		this.state = {
			revision: 0,
			source: initial.source,
			snapshot: initial,
			logs: initial.logs,
			status: "applied",
		};
	}
	read = () => this.state;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private publish(state: SessionState) {
		this.state = state;
		for (const listener of this.listeners) listener();
	}
	async edit(source: string) {
		if (this.closed || source === this.state.source) return;
		if (source === this.applied.source) {
			this.discard();
			return;
		}
		const revision = this.state.revision + 1;
		this.publish({
			revision,
			source,
			status: "pending",
			logs: this.state.logs,
			snapshot: this.state.snapshot,
		});
		try {
			const snapshot = await this.adapter.evaluate(source);
			if (!this.closed && revision === this.state.revision)
				this.publish({
					revision,
					source,
					status: "draft",
					snapshot: { ...snapshot, source },
					logs: snapshot.logs,
				});
		} catch (error) {
			const diagnostic =
				error instanceof Error ? error.message : "Evaluation failed";
			if (!this.closed && revision === this.state.revision)
				this.publish({
					revision,
					source,
					status: "invalid",
					snapshot: this.state.snapshot,
					diagnostic,
					logs: [`Revision ${revision} failed · ${diagnostic}`],
				});
		}
	}
	apply() {
		if (this.closed || this.state.status !== "draft") return;
		this.applied = this.state.snapshot;
		this.publish({ ...this.state, status: "applied" });
	}
	discard() {
		if (this.closed) return;
		this.publish({
			revision: this.state.revision + 1,
			source: this.applied.source,
			snapshot: this.applied,
			logs: this.state.logs,
			status: "applied",
		});
	}
	close() {
		if (this.closed) return;
		this.closed = true;
		this.listeners.clear();
		this.adapter.close();
	}
}
