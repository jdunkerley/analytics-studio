import type {
	EvaluationState,
	GraphDiscovery,
	GraphEditor,
	GraphSnapshot,
	SourceDraftEditor,
	WorkflowSnapshot,
} from "./index";

/** Stable external store for both automatic and explicit source editors. */
export interface ObservableEditor
	extends Partial<GraphEditor>,
		Partial<GraphDiscovery> {
	read(): EvaluationState;
	subscribe(listener: () => void): () => void;
	readGraph?(): GraphSnapshot | undefined;
	readonly canUndo?: boolean;
	readonly canRedo?: boolean;
	undo?(): void | Promise<void>;
	redo?(): void | Promise<void>;
	apply?(): void | Promise<void>;
}

export class SourceConflict extends Error {}
/** A draft keeps its base revision while the confirmed project can advance. */
export class DraftSession implements ObservableEditor {
	private submitted?: string;
	private conflicted = false;
	private listeners = new Set<() => void>();
	private state: EvaluationState;
	private confirmed: EvaluationState;
	constructor(
		private writer: SourceDraftEditor,
		snapshot: WorkflowSnapshot,
		revision: number,
	) {
		this.state = this.confirmed = this.applied(snapshot, revision);
	}
	private applied(
		snapshot: WorkflowSnapshot,
		revision: number,
	): EvaluationState {
		return {
			snapshot,
			revision,
			source: snapshot.source,
			logs: snapshot.logs,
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
	private publish(state: EvaluationState) {
		this.state = state;
		for (const listener of this.listeners) listener();
	}
	sync(snapshot: WorkflowSnapshot, revision: number) {
		if (revision < this.confirmed.revision) return;
		if (
			this.confirmed.snapshot === snapshot &&
			this.confirmed.revision === revision
		)
			return;
		this.confirmed = this.applied(snapshot, revision);
		if (this.state.status === "applied") this.publish(this.confirmed);
	}
	discard() {
		if (this.conflicted) {
			this.change(this.confirmed.source);
			return;
		}
		if (this.state.status === "pending") {
			if (this.submitted !== undefined) this.change(this.submitted);
		} else this.publish(this.confirmed);
	}
	change(source: string) {
		if (this.conflicted) {
			this.publish({
				...this.state,
				source,
				status: "invalid",
				diagnostic: "Workflow changed. Reopen the project.",
			});
			return;
		}
		if (this.state.status === "pending") {
			this.publish({ ...this.state, source });
			return;
		}
		this.publish(
			source === this.confirmed.source
				? this.confirmed
				: { ...this.state, source, status: "draft", diagnostic: undefined },
		);
	}
	async apply() {
		const { source, revision, status } = this.state;
		if (
			this.conflicted ||
			status === "applied" ||
			status === "pending" ||
			revision !== this.confirmed.revision
		)
			return;
		this.submitted = source;
		this.publish({ ...this.state, status: "pending", diagnostic: undefined });
		try {
			const confirmed = await this.writer.applySource(source, revision);
			if (confirmed.revision < this.confirmed.revision)
				throw new SourceConflict("Workflow changed. Reopen the project.");
			this.sync(confirmed.snapshot, confirmed.revision);
		} catch (error) {
			this.conflicted = error instanceof SourceConflict;
			if (!this.conflicted && this.state.source !== source) {
				this.publish(
					this.state.source === this.confirmed.source
						? this.confirmed
						: { ...this.state, status: "draft" },
				);
				return;
			}
			this.publish({
				...this.state,
				status: "invalid",
				diagnostic:
					error instanceof Error ? error.message : "Could not apply source.",
			});
			return;
		}
		const latest = this.state.source;
		this.publish(
			latest === source || latest === this.confirmed.source
				? this.confirmed
				: { ...this.confirmed, source: latest, status: "draft" },
		);
	}
}
