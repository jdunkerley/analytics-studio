import {
	type CallBackend,
	type ComponentDescriptor,
	type DiscoveryRequest,
	type DiscoveryResult,
	type EditResult,
	type GraphEdit,
	type GraphSnapshot,
	notifySubscribers,
	type WorkflowSession,
} from "@analytics-studio/sdk";
import { appendStep, type CallAdapter } from "./graph-edit";

const nothing: GraphSnapshot = {
	graphId: "",
	revision: 0,
	nodes: [],
	capabilities: { source: false, execution: false, history: false },
};
const refused = (message: string) => ({ status: "rejected" as const, message });

/** An engine without graph editing still lists operations. Give its steps a graph. */
function stepsOnly(session: WorkflowSession): GraphSnapshot | undefined {
	const { status, revision, snapshot } = session.read();
	if (status !== "applied") return;
	return {
		...nothing,
		graphId: "steps",
		revision,
		nodes: snapshot.steps.map(({ id, name, result }) => ({
			id,
			name,
			inputs: [],
			outputs: [{ id: "result", type: result.kind }],
		})),
	};
}
function operations(
	session: WorkflowSession,
	context: DiscoveryRequest["context"],
): readonly ComponentDescriptor[] {
	const producer =
		context.kind === "append" ? context.producer.nodeId : undefined;
	return (session.operations ?? [])
		.filter((o) => o.producer === producer)
		.map((o) => ({
			category: "",
			aliases: [],
			result: "",
			...o.component,
			key: o.component?.key ?? o.id,
			label: o.label,
			name: o.name,
			arguments: o.arguments,
			defaults: o.defaults ?? o.arguments.map(() => ""),
		}));
}
async function append(session: WorkflowSession, edit: GraphEdit) {
	const [command] = edit.commands;
	const operation =
		command?.kind === "create" &&
		session.operations?.find(
			(o) =>
				(o.component?.key ?? o.id) === command.operationId &&
				o.producer === command.producer?.nodeId,
		);
	if (!operation) throw Error("This project is read-only.");
	await appendStep(session, operation, command.name, command.values, {
		current: edit.baseRevision,
	});
}

/** The canvas's props as the part of a session that incomplete calls use. Slice 6 of
 * docs/superpowers/specs/2026-12-23-studio-session-design.md passes the canvas a
 * session instead, which removes this. */
export class CanvasBackend implements CallBackend {
	private readonly listeners = new Set<() => void>();
	private running = false;
	/** The last edit was confirmed at this revision, which the props do not show yet. */
	private behind?: Pick<GraphSnapshot, "graphId" | "revision">;
	private steps?: GraphSnapshot;
	private state: ReturnType<CallBackend["read"]>;
	constructor(
		private adapter: CallAdapter,
		private focus: (id: string) => void,
	) {
		this.state = this.project();
	}
	read = () => this.state;
	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private project(): ReturnType<CallBackend["read"]> {
		const { graph, displayGraph, local, historyPosition } = this.adapter;
		const steps =
			graph || displayGraph || !local ? undefined : stepsOnly(local);
		if (steps?.revision !== this.steps?.revision) this.steps = steps;
		const editable = graph ?? this.steps;
		const busy = this.running || this.behind || !editable;
		return {
			graph: editable ?? displayGraph ?? nothing,
			connection: "open",
			history: { position: historyPosition ?? 0 },
			...(busy && { pending: { kind: "edit" } }),
		};
	}
	/** Take the props of the render that was just committed. */
	update(adapter: CallAdapter, focus: (id: string) => void) {
		this.adapter = adapter;
		this.focus = focus;
		const { behind } = this;
		if (
			behind &&
			adapter.graph &&
			(adapter.graph.graphId !== behind.graphId ||
				adapter.graph.revision >= behind.revision)
		)
			this.behind = undefined;
		const { graph, history, pending } = this.state;
		const next = this.project();
		if (
			next.graph === graph &&
			next.history.position === history.position &&
			!next.pending === !pending
		)
			return;
		this.state = next;
		notifySubscribers(this.listeners);
	}
	async discover(request: DiscoveryRequest): Promise<DiscoveryResult> {
		const { discovery, writer, local } = this.adapter;
		if (!writer && local)
			return {
				kind: "components",
				components: operations(local, request.context),
			};
		return (
			discovery?.discover(request) ?? {
				kind: "unavailable",
				message: "Component discovery unavailable.",
			}
		);
	}
	async commit(edit: GraphEdit): Promise<EditResult> {
		const { writer, changed, local, immediate } = this.adapter;
		if (writer) {
			const preview = writer.previewGraphEdit(edit);
			if (preview.status === "conflict")
				return refused("Workflow changed. Try again.");
			if (preview.status !== "ready") return preview;
		} else if (!local) return refused("This project is read-only.");
		if (!immediate) {
			this.running = true;
			this.state = this.project();
			notifySubscribers(this.listeners);
		}
		try {
			if (!writer) {
				if (local) await append(local, edit);
				return { status: "unchanged" };
			}
			const result = await writer.commitGraphEdit(edit);
			if (result.status !== "committed" && result.status !== "unchanged")
				return result;
			if (result.status === "committed")
				this.behind = { graphId: edit.graphId, revision: result.revision };
			changed?.();
			const [created] = result.status === "committed" ? result.affected : [];
			// Bike keeps the focus on Add source until slice 7.
			if (created && !local && edit.commands[0]?.kind === "create")
				this.focus(created);
			return result;
		} finally {
			this.running = false;
			this.state = this.project();
		}
	}
}
