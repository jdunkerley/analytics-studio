import {
	type ComponentContext,
	type ComponentDescriptor,
	type DiscoveryRequest,
	type DiscoveryResult,
	discoverGraph,
} from "./discovery";
import type { ObservableEditor } from "./draft";
import type {
	EditFailure,
	EditPreview,
	EditResult,
	EditSummary,
	GraphCommand,
	GraphEdit,
	GraphEditor,
} from "./edits";
import { validatePlainEdit } from "./edits";
import { type GraphBinding, type GraphSnapshot, graphEdges } from "./graph";
import type {
	Connection,
	Operation,
	ProjectFiles,
	StepEdit,
	WorkflowSnapshot,
} from "./index";
import {
	type GraphResults,
	type OutputResult,
	projectResults,
} from "./results";
import type {
	SessionCapabilities,
	SourceCompletion,
	SourceSelection,
} from "./studio-session";
import { notifySubscribers } from "./subscribers";

// Project only declared fields. Adapter metadata can contain mutable state
// or cycles and must never enter the serialisable graph or be frozen here.
function copyBinding(binding: GraphBinding): GraphBinding {
	switch (binding.kind) {
		case "connection": {
			const { nodeId, portId } = binding.source;
			return Object.freeze({
				kind: binding.kind,
				source: Object.freeze({ nodeId, portId }),
			});
		}
		case "expression":
			return Object.freeze({ kind: binding.kind, text: binding.text });
		case "literal":
			return Object.freeze({ kind: binding.kind, value: binding.value });
		case "default":
		case "missing":
		case "unbound":
			return Object.freeze({ kind: binding.kind });
	}
}

type Argument = ComponentDescriptor["arguments"][number];
// Name every field so adapter metadata stays out and a new field cannot be dropped silently.
function copyArgument(a: Argument): Argument {
	const copy: { [K in keyof Required<Argument>]: Argument[K] } = {
		label: a.label,
		portId: a.portId,
		type: a.type,
		feeds: a.feeds && Object.freeze([...a.feeds]),
		widget: a.widget,
		defaultExpression: a.defaultExpression,
		outputChoicePrefix: a.outputChoicePrefix,
		choices: Object.freeze([...a.choices]),
		literal: a.literal,
		file: a.file && Object.freeze({ accept: a.file.accept, name: a.file.name }),
		editor: a.editor,
		optional: a.optional,
	};
	return Object.freeze(copy);
}
export function immutableGraph(
	graph: Omit<GraphSnapshot, "revision">,
	revision: number,
): GraphSnapshot {
	const nodes = Array.from(
		graph.nodes,
		({ id, name, label, expression, inputs, outputs, parameters }) =>
			Object.freeze({
				id,
				name,
				...(label === undefined ? {} : { label }),
				...(parameters && {
					parameters: Object.freeze({
						key: parameters.key,
						label: parameters.label,
						name: parameters.name,
						category: parameters.category,
						result: parameters.result,
						qualifiedName: parameters.qualifiedName,
						receiverType: parameters.receiverType,
						documentation: parameters.documentation,
						unavailable: parameters.unavailable,
						aliases: Object.freeze([...parameters.aliases]),
						defaults: Object.freeze([...parameters.defaults]),
						arguments: Object.freeze(
							Array.from(parameters.arguments, copyArgument),
						),
					}),
				}),
				...(expression === undefined ? {} : { expression }),
				inputs: Object.freeze(
					Array.from(
						inputs,
						({
							id,
							type,
							role,
							required,
							insertable,
							binding,
							compatibleSources,
						}) =>
							Object.freeze({
								id,
								type,
								role,
								required,
								...(insertable && { insertable }),
								binding: copyBinding(binding),
								...(compatibleSources && {
									compatibleSources: Object.freeze([...compatibleSources]),
								}),
							}),
					),
				),
				outputs: Object.freeze(
					Array.from(outputs, ({ id, type, typeName }) =>
						Object.freeze({
							id,
							type,
							...(typeName !== undefined && { typeName }),
						}),
					),
				),
			}),
	);
	const {
		source,
		execution,
		history,
		rename,
		setExpression,
		createSource,
		editSource,
		connect,
	} = graph.capabilities;
	return Object.freeze({
		graphId: graph.graphId,
		revision,
		capabilities: Object.freeze({
			source,
			execution,
			history,
			rename,
			setExpression,
			createSource,
			editSource,
			connect,
		}),
		nodes: Object.freeze(nodes),
	});
}

export interface EvaluationAdapter {
	/** Project already evaluated outputs for this exact applied document. No execution or side effects. */
	results?(snapshot: WorkflowSnapshot): readonly OutputResult[];
	/** List what fits a place in the graph. Supply it with graph, planGraphEdit and
	 * capabilities, which sourceSession needs together. Capabilities decide which controls
	 * appear. Step IDs, argument IDs and component
	 * keys map to nodes, input ports and descriptor keys within each producer context. One output per step. */
	components?(
		snapshot: WorkflowSnapshot,
		context: ComponentContext,
	): readonly ComponentDescriptor[];
	/** Pure and deterministic. Validate the entire batch or throw. Never publish intermediate states. */
	planGraphEdit?(
		snapshot: WorkflowSnapshot,
		commands: readonly GraphCommand[],
	): EditSummary & { readonly source: string };
	/** Project the applied document without executing it. Keep graphId stable within a session and use a fresh ID when revisions restart. */
	graph?(snapshot: WorkflowSnapshot): Omit<GraphSnapshot, "revision">;
	/**
	 * Validate without evaluating or mutating the workflow. Preview and
	 * confirmation call this separately. Return identical source and description
	 * for the same snapshot and connection, independent of mutable settings.
	 * Only `connect` and `previewConnection` use it. Sessions plan wires with planGraphEdit.
	 */
	planConnection?(
		snapshot: WorkflowSnapshot,
		connection: Connection,
	): { source: string; description: string };
	/** Completions in Code. The pickers use components. */
	complete?(
		snapshot: WorkflowSnapshot,
		selection: SourceSelection,
	): readonly SourceCompletion[];
	/** Only `append` uses these. */
	operations?(snapshot: WorkflowSnapshot): readonly Operation[];
	/** What the user can do with this applied document. Required by sourceSession. */
	capabilities?(snapshot: WorkflowSnapshot): SessionCapabilities;
	/** Set true only when patch supports reconnect edits. Defaults to disabled. */
	readonly reconnect?: boolean;
	readonly files?: ProjectFiles;
	/** Patch only bound tokens. Throw on invalid input or a name collision. */
	patch?(source: string, edit: StepEdit): string;
	/** Adapters may normalize source. The session preserves the submitted text. */
	evaluate(source: string): Promise<WorkflowSnapshot>;
	close(): void;
}
export interface EvaluationState {
	readonly revision: number;
	readonly source: string;
	readonly snapshot: WorkflowSnapshot;
	/** Latest evaluation or history restoration. Discard preserves the log. */
	readonly logs: readonly string[];
	readonly status: "applied" | "pending" | "draft" | "invalid";
	readonly diagnostic?: string;
	/** The card awaiting evaluation, if this revision came from a card. */
	readonly pendingStepId?: string;
}

function validateRanges(snapshot: WorkflowSnapshot, source: string) {
	for (const { range, expression } of snapshot.steps) {
		if (
			range &&
			(!Number.isInteger(range.from) ||
				!Number.isInteger(range.to) ||
				range.from < 0 ||
				range.to < range.from ||
				range.to > source.length ||
				source.slice(range.from, range.to) !== expression)
		)
			throw new Error("Expression range does not match submitted source.");
	}
}

/** Each input supersedes every outstanding reply, including errors. */
export class WorkflowSession implements GraphEditor, ObservableEditor {
	get graphControls() {
		return !!(
			this.adapter.components &&
			this.adapter.graph &&
			this.adapter.planGraphEdit
		);
	}
	/** Capabilities of the applied document, when the adapter declares them. */
	get capabilities() {
		return this.adapter.capabilities?.(this.applied);
	}
	discover(query: DiscoveryRequest): DiscoveryResult {
		if (!this.graphControls)
			return { kind: "unavailable", message: "Graph editing unavailable." };
		return discoverGraph(
			this.readGraph(),
			query,
			this,
			(context) => this.adapter.components?.(this.applied, context) ?? [],
			this.capabilities,
		);
	}
	get files() {
		return this.adapter.files;
	}
	private applied: WorkflowSnapshot;
	private past: WorkflowSnapshot[] = [];
	private future: WorkflowSnapshot[] = [];
	get historyPosition() {
		return this.past.length;
	}
	get canUndo() {
		return this.state.status === "applied" && this.past.length > 0;
	}
	get canRedo() {
		return this.state.status === "applied" && this.future.length > 0;
	}
	get canReconnect() {
		return this.canPatch && this.adapter.reconnect === true;
	}
	get canConnect() {
		return !!this.adapter.planConnection;
	}
	private plan(connection: Connection, revision: number) {
		if (
			this.closed ||
			this.state.status !== "applied" ||
			revision !== this.state.revision ||
			!this.adapter.planConnection
		)
			throw new Error("Workflow changed. Start the connection again.");
		return this.adapter.planConnection(this.applied, connection);
	}
	previewConnection(connection: Connection, revision: number) {
		return this.plan(connection, revision).description;
	}
	async connect(connection: Connection, revision: number) {
		const { source } = this.plan(connection, revision);
		if (!(await this.commitCandidate(source, connection.to.stepId)))
			throw new Error("Connection superseded or not committed.");
	}
	/** Completions for a selection in the applied document. */
	complete(selection: SourceSelection) {
		return this.adapter.complete?.(this.applied, selection) ?? [];
	}
	/** Reject if a newer revision or closing the session prevents the commit. */
	async append(operation: Operation, name: string, values: readonly string[]) {
		if (!this.adapter.operations) throw new Error("Operations unavailable.");
		if (this.closed || this.state.status !== "applied")
			throw new Error("Resolve the draft first.");
		const matches = this.adapter
			.operations(this.applied)
			.filter(
				(item) =>
					item.id === operation.id && item.producer === operation.producer,
			);
		const current = matches.length === 1 ? matches[0] : undefined;
		if (!current) throw new Error("Operation unavailable.");
		const committed = await this.commitCandidate(
			current.append(name, values),
			"@append",
		);
		if (!committed) throw new Error("Append superseded or not committed.");
	}
	get canPatch() {
		return !!this.adapter.patch;
	}
	get ambiguousRenames() {
		return this.reusedNames(this.state.snapshot);
	}
	private reusedNames(candidate: WorkflowSnapshot) {
		const before = new Map(
			this.applied.steps.map((step) => [step.id, step.name]),
		);
		const after = new Map(candidate.steps.map((step) => [step.id, step.name]));
		const ids = new Set([...before.keys(), ...after.keys()]);
		const changes = Array.from(ids, (id) => ({
			from: before.get(id),
			to: after.get(id),
		})).filter(({ from, to }) => from !== to);
		const released = new Set(changes.map((change) => change.from));
		return changes.some(({ to }) => to !== undefined && released.has(to))
			? changes
			: [];
	}
	private state: EvaluationState;
	private listeners = new Set<() => void>();
	private closed = false;
	constructor(
		initial: WorkflowSnapshot,
		private readonly adapter: EvaluationAdapter,
		private readonly onSubscriberError?: (error: unknown) => void,
	) {
		validateRanges(initial, initial.source);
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
	private lastGraph?: GraphSnapshot;
	/** Last projected graph for disabled controls. Only readGraph authorizes edits. */
	get lastConfirmedGraph() {
		return this.closed ? undefined : this.lastGraph;
	}
	/** Only applied revisions are addressable for graph edits. */
	readGraph(): GraphSnapshot | undefined {
		if (this.closed || this.state.status !== "applied" || !this.adapter.graph)
			return;
		if (this.lastGraph?.revision === this.state.revision) return this.lastGraph;
		const graph = immutableGraph(
			this.adapter.graph(this.applied),
			this.state.revision,
		);
		if (this.lastGraph && this.lastGraph.graphId !== graph.graphId)
			throw Error("Graph ID changed within the session.");
		graphEdges(graph);
		this.lastGraph = graph;
		return graph;
	}
	/** Source adapters opt into projected previews by supplying both hooks. */
	get projectsResults() {
		return !!(this.adapter.graph && this.adapter.results);
	}
	private lastResults?: GraphResults;
	readResults(): GraphResults | undefined {
		if (!this.adapter.results) return;
		const graph = this.readGraph();
		if (!graph?.capabilities.execution) return;
		if (this.lastResults?.revision === graph.revision) return this.lastResults;
		const results = projectResults(graph, this.adapter.results(this.applied));
		this.lastResults = results;
		return results;
	}
	private planEdit(
		request: GraphEdit,
	): EditFailure | { status: "ready"; source: string; summary: EditSummary } {
		if (
			this.closed ||
			this.state.status !== "applied" ||
			request.baseRevision !== this.state.revision
		)
			return { status: "conflict", revision: this.state.revision };
		try {
			const graph = this.readGraph();
			if (!graph || !this.adapter.planGraphEdit)
				return { status: "rejected", message: "Graph editing unavailable." };
			if (graph.graphId !== request.graphId)
				return { status: "conflict", revision: this.state.revision };
			validatePlainEdit(request);
			if (!request.commands.length) return { status: "unchanged" };
			const { source, description, affected } = this.adapter.planGraphEdit(
				this.applied,
				request.commands,
			);
			if (source === this.applied.source) return { status: "unchanged" };
			return {
				status: "ready",
				source,
				summary: { description, affected: Array.from(affected) },
			};
		} catch (error) {
			return {
				status: "rejected",
				message:
					error instanceof Error && error.message.trim()
						? error.message
						: "Unable to plan edit.",
			};
		}
	}
	previewGraphEdit(request: GraphEdit): EditPreview {
		const plan = this.planEdit(request);
		return plan.status === "ready"
			? { status: "ready", ...plan.summary }
			: plan;
	}
	async commitGraphEdit(request: GraphEdit): Promise<EditResult> {
		const plan = this.planEdit(request);
		if (plan.status !== "ready") return plan;
		const { source, summary } = plan;
		const revision = this.state.revision + 1;
		const graphId = request.graphId;
		const superseded = () => this.closed || this.state.revision !== revision;
		const conflict = () => ({
			status: "conflict" as const,
			revision: this.state.revision,
		});
		this.publish({
			...this.state,
			revision,
			status: "pending",
			pendingStepId: summary.affected[0] ?? "@graph",
		});
		if (superseded()) return conflict();
		let next: WorkflowSnapshot;
		let graph: GraphSnapshot;
		try {
			const result = await this.adapter.evaluate(source);
			if (superseded()) return conflict();
			next = { ...result, source };
			validateRanges(next, source);
			if (this.reusedNames(next).length)
				throw Error("Confirm reused names in Code before applying this edit.");
			if (!this.adapter.graph) throw Error("Graph editing unavailable.");
			graph = immutableGraph(this.adapter.graph(next), revision);
			if (graph.graphId !== graphId)
				throw Error("Graph ID changed within the session.");
			graphEdges(graph);
		} catch (error) {
			if (superseded()) return conflict();
			const message =
				error instanceof Error && error.message.trim()
					? error.message
					: "Unable to apply edit.";
			this.publish({
				status: "applied",
				revision,
				snapshot: this.applied,
				source: this.applied.source,
				logs: [`Revision ${revision} failed · ${message}`],
			});
			return { status: "rejected", message, restored: revision };
		}
		if (superseded()) return conflict();
		this.past.push(this.applied);
		this.future = [];
		this.applied = next;
		this.lastGraph = graph;
		this.publish({
			status: "applied",
			revision,
			snapshot: next,
			source,
			logs: next.logs,
		});
		return { status: "committed", revision, ...summary };
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private publish(state: EvaluationState) {
		this.state = state;
		notifySubscribers(this.listeners, this.onSubscriberError);
	}
	edit(source: string) {
		return this.evaluate(source);
	}
	private async evaluate(source: string, pendingStepId?: string) {
		if (this.closed || source === this.state.source) return;
		if (source === this.applied.source) {
			this.discard();
			return;
		}
		const revision = this.state.revision + 1;
		this.publish({
			revision,
			// Keep local Code history intact until the card candidate succeeds.
			source: pendingStepId === undefined ? source : this.applied.source,
			status: "pending",
			pendingStepId,
			logs: this.state.logs,
			snapshot: this.state.snapshot,
		});
		try {
			const snapshot = await this.adapter.evaluate(source);
			validateRanges(snapshot, source);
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
				error instanceof Error && error.message.trim()
					? error.message
					: "Evaluation failed";
			if (this.closed || revision !== this.state.revision) return;
			const logs = [`Revision ${revision} failed · ${diagnostic}`];
			if (pendingStepId !== undefined) {
				// A failed card submission stays in the form, not in the Code draft.
				this.publish({
					revision,
					source: this.applied.source,
					snapshot: this.applied,
					status: "applied",
					logs,
				});
				throw new Error(diagnostic, { cause: error });
			}
			this.publish({
				revision,
				source,
				status: "invalid",
				snapshot: this.state.snapshot,
				diagnostic,
				logs,
			});
		}
	}
	async change(edit: StepEdit) {
		if (this.closed || this.state.status !== "applied" || !this.adapter.patch)
			throw new Error("Resolve the Code draft before editing a step.");
		if (edit.reconnect && !this.canReconnect)
			throw new Error("Reconnect unavailable.");
		if (
			edit.expression !== undefined &&
			(edit.stream ||
				edit.reconnect ||
				edit.value !== undefined ||
				!this.applied.steps.some(
					(s) =>
						s.id === edit.id && s.name === edit.name && s.editableExpression,
				))
		)
			throw new Error("Expression edit unavailable.");
		if (edit.stream) {
			const step = this.applied.steps.find((s) => s.id === edit.id);
			const supported =
				edit.stream.kind === "insert"
					? step?.insert && step.insert.argument === edit.stream.argument
					: step?.replacements?.includes(edit.stream.replacement);
			if (
				!supported ||
				edit.value !== undefined ||
				edit.reconnect ||
				step?.name !== edit.name
			)
				throw new Error("Stream edit unavailable.");
		}
		const source = this.adapter.patch(this.applied.source, edit);
		if (edit.stream && source === this.applied.source)
			throw new Error("Stream edit did not change the workflow.");
		const committed = await this.commitCandidate(source, edit.id);
		if (edit.stream && !committed)
			throw new Error("Stream edit superseded or not committed.");
	}
	private candidate?: { revision: number; committed: boolean };
	private async commitCandidate(source: string, id: string) {
		if (source === this.applied.source) return false;
		// Keep the outcome local even if a subscriber applies, undoes or starts
		// another operation before the evaluation promise resumes.
		const candidate = { revision: this.state.revision + 1, committed: false };
		this.candidate = candidate;
		try {
			await this.evaluate(source, id);
			if (this.state.revision === candidate.revision && !candidate.committed)
				this.apply();
			return candidate.committed;
		} finally {
			if (this.candidate === candidate) this.candidate = undefined;
		}
	}
	undo() {
		if (!this.closed && this.canUndo) this.restore(this.past, this.future);
	}
	redo() {
		if (!this.closed && this.canRedo) this.restore(this.future, this.past);
	}
	private restore(from: WorkflowSnapshot[], to: WorkflowSnapshot[]) {
		const snapshot = from.pop();
		if (!snapshot) return;
		to.push(this.applied);
		this.applied = snapshot;
		this.publish({
			revision: this.state.revision + 1,
			status: "applied",
			source: snapshot.source,
			snapshot,
			logs: [...snapshot.logs, "Restored from document history."],
		});
	}
	apply(confirmed = false) {
		if (this.closed || this.state.status !== "draft") return;
		if (!confirmed && this.ambiguousRenames.length) return;
		this.past.push(this.applied);
		this.future = [];
		this.applied = this.state.snapshot;
		if (this.candidate?.revision === this.state.revision)
			this.candidate.committed = true;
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
