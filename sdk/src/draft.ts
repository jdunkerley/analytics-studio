import type {
	GraphDiscovery,
	GraphEditor,
	GraphSnapshot,
	SessionState,
	SourceDraftEditor,
	WorkflowSnapshot,
} from "./index";

/** Stable external store for both automatic and explicit source editors. */
export interface ObservableEditor
	extends Partial<GraphEditor>,
		Partial<GraphDiscovery> {
	read(): SessionState;
	subscribe(listener: () => void): () => void;
	readGraph?(): GraphSnapshot | undefined;
	readonly canUndo?: boolean;
	readonly canRedo?: boolean;
	undo?(): void | Promise<void>;
	redo?(): void | Promise<void>;
	apply?(): void | Promise<void>;
}

/** A draft keeps its base revision while the confirmed project can advance. */
export class DraftSession implements ObservableEditor {
	private listeners = new Set<() => void>();
	private state: SessionState;
	private confirmed: SessionState;
	constructor(
		private writer: SourceDraftEditor,
		snapshot: WorkflowSnapshot,
		revision: number,
	) {
		this.state = this.confirmed = this.applied(snapshot, revision);
	}
	private applied(snapshot: WorkflowSnapshot, revision: number): SessionState {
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
	private publish(state: SessionState) {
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
	change(source: string) {
		if (this.state.status === "pending") return;
		this.publish(
			source === this.confirmed.source
				? this.confirmed
				: { ...this.state, source, status: "draft", diagnostic: undefined },
		);
	}
	async apply() {
		const { source, revision, status } = this.state;
		if (
			status === "applied" ||
			status === "pending" ||
			revision !== this.confirmed.revision
		)
			return;
		this.publish({ ...this.state, status: "pending", diagnostic: undefined });
		try {
			const confirmed = await this.writer.applySource(source, revision);
			this.sync(confirmed.snapshot, confirmed.revision);
		} catch (error) {
			this.publish({
				...this.state,
				status: "invalid",
				diagnostic:
					error instanceof Error ? error.message : "Could not apply source.",
			});
			return;
		}
		this.publish(this.confirmed);
	}
}
