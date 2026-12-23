import type {
	ComponentContext,
	Connection,
	DiscoveryCursor,
	DiscoveryResult,
	GraphCommand,
	GraphEdit,
	GraphEditor,
	GraphSnapshot,
	Operation,
	PortRef,
	StepEdit,
	StructuredGraph,
	WorkflowSession,
} from "@analytics-studio/sdk";
import type { RemotePicker } from "./add-step";

// Preserve graph identity and revision from the gesture that produced the command.
export function request(
	graph: GraphSnapshot,
	...commands: GraphCommand[]
): GraphEdit {
	return { graphId: graph.graphId, baseRevision: graph.revision, commands };
}
export async function submit(
	editor: Pick<GraphEditor, "commitGraphEdit">,
	edit: GraphEdit,
) {
	const result = await editor.commitGraphEdit(edit);
	switch (result.status) {
		case "committed":
			return result;
		case "unchanged":
			return;
		case "conflict":
			throw Error("Workflow changed. Start the edit again.");
		case "rejected":
			throw Error(result.message);
	}
}

export function singleOutput(graph: GraphSnapshot, nodeId: string): PortRef {
	const outputs = graph.nodes.find((n) => n.id === nodeId)?.outputs;
	const output = outputs?.[0];
	if (!output || outputs?.length !== 1) throw Error("Choose one output.");
	return { nodeId, portId: output.id };
}

// Only the submission that entered pending can advance this form after a failed
// evaluation. A discard or any intervening edit must still invalidate it.
async function submitForm<T>(
	session: WorkflowSession,
	baseRevision: number,
	openedAt: { current: number },
	send: () => Promise<T>,
) {
	const original = session.read().snapshot;
	const submission = send();
	const submitted = session.read();
	try {
		return await submission;
	} catch (error) {
		const current = session.read();
		if (
			submitted.revision === baseRevision + 1 &&
			current.status === "applied" &&
			current.revision === submitted.revision &&
			current.snapshot === original &&
			openedAt.current === baseRevision
		)
			openedAt.current = submitted.revision;
		throw error;
	}
}
export async function changeStep(
	session: WorkflowSession,
	edit: StepEdit,
	openedAt: { current: number },
) {
	if (!session.graphControls) return session.change(edit);
	const graph = session.readGraph();
	if (!graph || graph.revision !== openedAt.current)
		throw Error("Workflow changed. Start the edit again.");
	const nodeId = edit.id;
	const node = graph.nodes.find((n) => n.id === nodeId);
	if (!node) throw Error("Unknown step.");
	const commands: GraphCommand[] = [];
	const { stream, reconnect, expression, value, name } = edit;
	if (stream) {
		const step = session.read().snapshot.steps.find((s) => s.id === nodeId);
		if (stream.kind === "insert") {
			const target = { nodeId, portId: stream.argument };
			const operationId = components(session, graph, {
				kind: "insert",
				target,
			}).find((c) => c.key === step?.insert?.component?.key)?.key;
			if (!operationId || step?.insert?.argument !== stream.argument)
				throw Error("Insert unavailable.");
			commands.push({
				kind: "insert",
				operationId,
				target,
				values: [stream.value],
			});
		} else {
			const primary = node.inputs.find((p) => p.role === "primary");
			if (
				primary?.binding.kind !== "connection" ||
				primary.binding.source.nodeId !== stream.replacement
			)
				return submitForm(session, graph.revision, openedAt, () =>
					session.change(edit),
				);
			commands.push({ kind: "bypass", nodeIds: [nodeId] });
		}
	} else if (reconnect) {
		const target = { nodeId, portId: reconnect.argument };
		const binding = node.inputs.find((p) => p.id === target.portId)?.binding;
		if (
			binding?.kind === "connection" &&
			binding.source.nodeId === reconnect.stepId
		)
			return;
		commands.push({
			kind: "setInput",
			target,
			binding:
				reconnect.literal !== undefined
					? { kind: "literal", value: reconnect.literal }
					: {
							kind: "connection",
							source: singleOutput(graph, reconnect.stepId),
						},
		});
	} else if (expression !== undefined) {
		commands.push({ kind: "setExpression", nodeId, expression });
	} else {
		if (name !== node.name) commands.push({ kind: "rename", nodeId, name });
		if (value !== undefined && value !== node.expression)
			commands.push({ kind: "setValue", nodeId, value });
	}
	if (commands.length) {
		const committed = await submitForm(session, graph.revision, openedAt, () =>
			submit(session, request(graph, ...commands)),
		);
		if (stream && !committed)
			throw Error("Stream edit did not change the workflow.");
	}
}

export async function appendStep(
	session: WorkflowSession,
	operation: Operation,
	name: string,
	values: readonly string[],
	openedAt: { current: number },
) {
	if (!session.graphControls) return session.append(operation, name, values);
	const graph = session.readGraph();
	if (!graph || graph.revision !== openedAt.current)
		throw Error("Workflow changed. Choose the component again.");
	const operationId = operation.component?.key;
	if (!operationId) throw Error("Operation unavailable.");
	const producer = operation.producer
		? singleOutput(graph, operation.producer)
		: undefined;
	const created = await submitForm(session, graph.revision, openedAt, () =>
		submit(
			session,
			request(graph, { kind: "create", operationId, producer, name, values }),
		),
	);
	if (!created) throw Error("Step was not created.");
}

export type CanvasEditor = {
	editor: StructuredGraph;
	changed: () => void;
	locked: boolean;
};
function targetQuery(
	graph: GraphSnapshot,
	start: Pick<Connection, "producer" | "from">,
) {
	const producer = singleOutput(graph, start.producer);
	const from = start.from && {
		nodeId: start.from.stepId,
		portId: start.from.argument,
	};
	return {
		graphId: graph.graphId,
		revision: graph.revision,
		context: { kind: "targets" as const, producer, from },
	};
}
export async function remoteTargets(
	cursor: DiscoveryCursor,
	session: RemotePicker,
	start: Pick<Connection, "producer" | "from">,
) {
	const result = await cursor.query(targetQuery(session.graph, start).context);
	if (!result) return;
	return targetChoices(session, session.graph, start, result);
}
export function graphChoices(
	session: WorkflowSession | StructuredGraph,
	start: Pick<Connection, "producer" | "from">,
) {
	const graph = session.readGraph();
	if (!graph) throw Error("Workflow changed. Start the edit again.");
	const query = targetQuery(graph, start);
	return targetChoices(session, graph, start, session.discover(query));
}
function targetChoices(
	session: WorkflowSession | StructuredGraph | RemotePicker,
	graph: GraphSnapshot,
	start: Pick<Connection, "producer" | "from">,
	result: DiscoveryResult,
) {
	if (result.kind !== "targets")
		throw Error(
			result.kind === "unavailable"
				? result.message
				: "Workflow changed. Start the edit again.",
		);
	return result.choices.map(({ name, target, command, preview }) => {
		const connection = {
			...start,
			to: { stepId: target.nodeId, argument: target.portId },
		};
		const description =
			preview.status === "ready" &&
			!("graphControls" in session) &&
			"readGraph" in session
				? name
				: preview.status === "ready"
					? preview.description
					: preview.status === "rejected"
						? preview.message
						: "Input unavailable.";
		return {
			name,
			connection,
			revision: graph.revision,
			description,
			valid: preview.status === "ready",
			edit: request(graph, command),
		};
	});
}

export function components(
	session: WorkflowSession | StructuredGraph,
	graph: GraphSnapshot,
	context: ComponentContext,
) {
	const result = session.discover({
		graphId: graph.graphId,
		revision: graph.revision,
		context,
	});
	return result.kind === "components" ? result.components : [];
}

// The canvas-wide picker combines source and append contexts. Preserve the
// adapter's ordering, stable menu IDs and form validators during migration.
export function pickerOptions(
	session: WorkflowSession,
	options: readonly Operation[],
) {
	if (!session.graphControls) return options;
	const graph = session.readGraph();
	if (!graph) return [];
	const groups = new Map<string | undefined, ReturnType<typeof components>>();
	return options.flatMap((op) => {
		let group = groups.get(op.producer);
		if (!group) {
			group = components(
				session,
				graph,
				op.producer
					? { kind: "append", producer: singleOutput(graph, op.producer) }
					: { kind: "source" },
			);
			groups.set(op.producer, group);
		}
		const descriptor = group.find((d) => d.key === op.component?.key);
		if (!descriptor) return [];
		return [
			{
				...op,
				component: descriptor,
				label: descriptor.label,
				name: descriptor.name,
				arguments: descriptor.arguments,
				defaults: descriptor.defaults,
			},
		];
	});
}

export type CallAdapter = {
	displayGraph?: GraphSnapshot;
	submitExisting?: (
		edit: GraphEdit,
		onRestored: (graph: GraphSnapshot) => void,
	) => ReturnType<typeof submit>;
	historyPosition?: number;
	history?: WorkflowSession | StructuredGraph;
	locked?: boolean;
	graph?: GraphSnapshot;
	writer?: GraphEditor;
	changed?: () => void;
	local?: WorkflowSession;
	discovery?:
		| RemotePicker["discovery"]
		| WorkflowSession
		| CanvasEditor["editor"];
	immediate?: boolean;
};
export function callAdapter(
	session?: WorkflowSession | CanvasEditor,
	remote?: RemotePicker,
): CallAdapter {
	if (!session)
		return {
			historyPosition: remote?.history?.historyPosition,
			discovery: remote?.discovery,
			graph: remote?.graph,
			writer: remote?.writer,
			changed: remote?.changed,
		};
	if ("editor" in session)
		return {
			historyPosition: session.editor.historyPosition,
			history: session.editor,
			locked: session.locked,
			immediate: true,
			discovery: session.editor,
			graph: session.editor.readGraph(),
			writer: session.editor,
			changed: session.changed,
		};
	return {
		graph: session.readGraph?.(),
		displayGraph: session.lastConfirmedGraph,
		writer: session.graphControls ? session : undefined,
		async submitExisting(edit, onRestored) {
			const openedAt = { current: edit.baseRevision };
			try {
				return await submitForm(session, edit.baseRevision, openedAt, () =>
					submit(session, edit),
				);
			} catch (error) {
				const restored = session.readGraph();
				if (
					restored &&
					openedAt.current !== edit.baseRevision &&
					restored.revision === openedAt.current &&
					restored.graphId === edit.graphId
				)
					onRestored(restored);
				throw error;
			}
		},
		discovery: session,
		historyPosition: session.historyPosition,
		history: session,
		local: session,
	};
}
