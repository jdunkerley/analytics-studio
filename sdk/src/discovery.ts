import type { EditPreview, GraphCommand, GraphEditor } from "./edits";
import type { GraphSnapshot, PortRef } from "./graph";
import type { ComponentInfo } from "./index";
import type { Availability, SessionCapabilities } from "./studio-session";

/** Dynamic controls resolved for individual arguments. Values are opaque adapter tokens. */
export interface ArgumentControl {
	readonly name: string;
	/** Null leaves the basic editor in place. A message explains a failed resolution. */
	readonly editor: ArgumentEditor | null;
	readonly message?: string;
	/** False when asking again would give the same message. */
	readonly retryable?: boolean;
	readonly dependencies?: readonly string[];
	readonly searchable?: boolean;
}
export type ArgumentEditor = {
	readonly label?: string;
	readonly display?: "always" | "modified";
} & (
	| { readonly kind: "boolean" | "number" | "text" }
	| {
			readonly kind: "file";
			/** Bare suffixes such as csv. Empty or * means no additional engine restriction. */
			readonly extensions: readonly string[];
	  }
	| {
			readonly kind: "list";
			readonly itemDefault: string;
			readonly item: ArgumentEditor | null;
	  }
	| {
			readonly kind: "single" | "multiple";
			readonly choices: readonly {
				readonly label: string;
				readonly value: string;
				readonly groups?: readonly string[];
				readonly parameters: readonly ArgumentControl[];
			}[];
	  }
);

/** Use key as the operationId together with the requested context. */
export interface ComponentDescriptor extends ComponentInfo {
	/** The output this component is added to. Set in every answer to an `append` query. A
	 * `source` query can also offer components that need one. Absent for a source. */
	readonly producer?: PortRef;
	readonly label: string;
	readonly name: string;
	readonly arguments: readonly {
		readonly label: string;
		/** Existing input that owns its drag target, including positional ports whose IDs differ from the label. */
		readonly portId?: string;
		/** Adapter type for display, including unions. */
		readonly type?: string;
		readonly feeds?: readonly string[];
		/** Boolean widgets use booleanArgument tokens for literals and output names for feeds. */
		readonly widget?:
			| "boolean"
			| "integer"
			| "float"
			| "date"
			| "time"
			| "datetime"
			| "string"
			| "password"
			| "expression";
		/** Display only. Omit an optional value to let the backend apply it. */
		readonly defaultExpression?: string;
		/** Existing single-output graph ports in dependency order can defer choices until focus.
		 * Their native ports own drag targets. Use the argument from the current snapshot for lookup.
		 * Prefix output names by this string (possibly empty) to distinguish literals.
		 * choices then contains only the connected value, if any. */
		readonly outputChoicePrefix?: string;
		readonly choices: readonly string[];
		readonly literal?: boolean;
		readonly file?: { readonly accept: string; readonly name?: string };
		/** Live argument editor. Text values use JSON strings to distinguish empty from omitted. */
		readonly editor?: "text" | "feed" | "expression";
		/** Blank text leaves this argument unbound. */
		readonly optional?: boolean;
	}[];
	readonly defaults: readonly string[];
}
export type ComponentContext =
	| { readonly kind: "source"; readonly configureNodeId?: string }
	| {
			readonly kind: "append";
			readonly configureNodeId?: string;
			readonly producer: PortRef;
	  }
	| { readonly kind: "insert"; readonly target: PortRef };
export type DiscoveryContext =
	| ComponentContext
	| {
			readonly kind: "targets";
			readonly producer: PortRef;
			readonly from?: PortRef;
	  }
	/** Which outputs can feed an input. */
	| { readonly kind: "sources"; readonly target: PortRef }
	/** What can be done with a card. */
	| { readonly kind: "actions"; readonly nodeId: string };
/** Search beyond the initial menu. Send its version with every page. */
export interface ComponentSearch {
	readonly text: string;
	/** Resolve saved identities in the current context, with empty search text. */ readonly keys?: readonly string[];
	readonly offset?: number;
	readonly version?: number;
	readonly limit?: number;
}
export interface DiscoveryRequest {
	readonly controls?: never;
	readonly search?: ComponentSearch;
	readonly graphId: string;
	readonly revision: number;
	readonly context: DiscoveryContext;
}
export interface TargetChoice {
	readonly target: PortRef;
	readonly name: string;
	readonly command: Extract<GraphCommand, { kind: "setInput" | "swapInputs" }>;
	readonly preview: EditPreview;
}
export interface ActionChoice {
	/** The input that a move goes to, or the name of any other action. */
	readonly label: string;
	readonly command: Extract<
		GraphCommand,
		{ kind: "bypass" | "move" | "delete" }
	>;
	readonly preview: EditPreview;
}
export type DiscoveryResult =
	| { readonly kind: "conflict" }
	| {
			readonly kind: "unavailable";
			readonly message: string;
			readonly retryable?: boolean;
	  }
	| {
			readonly kind: "components";
			/** Present when additional components are searchable. next is the next offset. */
			readonly version?: number;
			readonly next?: number;
			readonly components: readonly ComponentDescriptor[];
	  }
	| { readonly kind: "targets"; readonly choices: readonly TargetChoice[] }
	/** Named by the step whose output each choice connects. */
	| { readonly kind: "sources"; readonly choices: readonly TargetChoice[] }
	| { readonly kind: "actions"; readonly choices: readonly ActionChoice[] };

export interface ControlRequest {
	readonly graphId: string;
	readonly revision: number;
	readonly context: Extract<ComponentContext, { kind: "append" }>;
	readonly controls: {
		/** Reserve this pending binding when checking possible references. */
		readonly draftName?: string;
		readonly key: string;
		readonly feeds: readonly {
			readonly name: string;
			readonly nodeId: string;
		}[];
	};
}
export type ControlResult =
	| Extract<DiscoveryResult, { kind: "conflict" }>
	| (Extract<DiscoveryResult, { kind: "unavailable" }> & {
			readonly retryable?: boolean;
	  })
	| {
			readonly kind: "controls";
			readonly arguments: readonly ArgumentControl[];
	  };
export interface FormSelection {
	readonly choice: string;
	readonly values: readonly string[];
}
export interface ArgumentForm {
	/** A recognized saved form refers to an option missing from current metadata. */
	readonly obsolete?: boolean;
	readonly choices: readonly {
		readonly label: string;
		readonly value: string;
		readonly fields: readonly {
			readonly name: string;
			readonly numeric: boolean;
			readonly options: readonly {
				readonly label: string;
				readonly value: string;
			}[];
		}[];
	}[];
	readonly selected?: FormSelection;
	encode(selection: FormSelection): string | undefined;
}
export interface GraphDiscovery {
	/** Map a nested editor to a form. Only a complete selection yields an argument token. */
	argumentForm?(
		editor: ArgumentEditor,
		current: string,
	): ArgumentForm | undefined;
	/** Call from a user action unless automatic resolution is already authorized. */
	readonly automaticControls?: boolean;
	controls?(
		request: ControlRequest,
		signal?: {
			readonly aborted: boolean;
			addEventListener(type: "abort", listener: () => void): void;
			removeEventListener(type: "abort", listener: () => void): void;
		},
	): Promise<ControlResult>;
	/** Changes invalidate settled and pending controls independently of graph edits. */
	readonly controlUpdates?: {
		read(): string;
		subscribe(listener: () => void): () => void;
	};
	discover(
		request: DiscoveryRequest,
	): DiscoveryResult | Promise<DiscoveryResult>;
}
function outputExists(graph: GraphSnapshot, port: PortRef) {
	return graph.nodes
		.find((n) => n.id === port.nodeId)
		?.outputs.some((p) => p.id === port.portId);
}
function input(graph: GraphSnapshot, port: PortRef) {
	return graph.nodes
		.find((n) => n.id === port.nodeId)
		?.inputs.find((p) => p.id === port.portId);
}

/** Name the output that an `append` query asked about on every component it found. */
export function withProducer(
	context: DiscoveryContext,
	result: DiscoveryResult,
): DiscoveryResult {
	if (context.kind !== "append" || result.kind !== "components") return result;
	const { producer } = context;
	return {
		...result,
		components: result.components.map((c) => ({ ...c, producer })),
	};
}

/** Commands that connect an input to each output that suits it. */
function connectionsTo(graph: GraphSnapshot, target: PortRef) {
	const port = input(graph, target);
	const known = port?.compatibleSources;
	return graph.nodes.flatMap((node) =>
		node.outputs
			.filter(({ type }) =>
				known ? known.includes(node.id) : type === port?.type,
			)
			.map(({ id }) => ({
				target,
				name: node.outputs.length > 1 ? node.name + "." + id : node.name,
				command: {
					kind: "setInput" as const,
					target,
					binding: {
						kind: "connection" as const,
						source: { nodeId: node.id, portId: id },
					},
				},
			})),
	);
}
/** Commands for one card. A step can move to any wire of the kind that it is on. */
function actionsOf(
	graph: GraphSnapshot,
	nodeId: string,
	offers: ActionOffers,
): readonly (Omit<ActionChoice, "preview"> & { offer: Availability })[] {
	const { bypass, move, delete: remove } = offers;
	const primary = graph.nodes
		.find((n) => n.id === nodeId)
		?.inputs.find((p) => p.role === "primary");
	const wires = graph.nodes.flatMap((n) =>
		n.id === nodeId
			? []
			: n.inputs
					.filter(
						(p) => p.type === primary?.type && p.binding.kind === "connection",
					)
					.map((p) => ({
						label: n.name + "." + p.id,
						target: { nodeId: n.id, portId: p.id },
					})),
	);
	return [
		...(bypass
			? [
					{
						label: "Bypass",
						command: { kind: "bypass" as const, nodeIds: [nodeId] },
						offer: bypass,
					},
				]
			: []),
		...(move
			? wires.map(({ label, target }) => ({
					label,
					command: { kind: "move" as const, nodeId, target },
					offer: move,
				}))
			: []),
		...(remove
			? [
					{
						label: "Delete",
						command: { kind: "delete" as const, nodeIds: [nodeId] },
						offer: remove,
					},
				]
			: []),
	];
}
type ActionOffers = Pick<SessionCapabilities, "bypass" | "move" | "delete">;

/** Run on the backend side of the boundary. One request serves the entire gesture.
 * `offers` says which actions the project has at all. */
export function discoverGraph(
	graph: GraphSnapshot | undefined,
	request: DiscoveryRequest,
	editor: Pick<GraphEditor, "previewGraphEdit"> | undefined,
	components: (context: ComponentContext) => readonly ComponentDescriptor[],
	offers: ActionOffers = {},
): DiscoveryResult {
	const { graphId, revision, context } = request;
	if (!graph || graph.graphId !== graphId || graph.revision !== revision)
		return { kind: "conflict" };
	if (
		(context.kind === "append" || context.kind === "targets") &&
		(!context.producer || !outputExists(graph, context.producer))
	)
		return { kind: "unavailable", message: "Output unavailable." };
	if (
		(context.kind === "insert" || context.kind === "sources") &&
		!input(graph, context.target)
	)
		return { kind: "unavailable", message: "Input unavailable." };
	if (
		context.kind === "actions" &&
		!graph.nodes.some((n) => n.id === context.nodeId)
	)
		return { kind: "unavailable", message: "Step unavailable." };
	if (
		context.kind === "source" ||
		context.kind === "append" ||
		context.kind === "insert"
	)
		return withProducer(context, {
			kind: "components",
			components: components(context),
		});
	if (!editor)
		return { kind: "unavailable", message: "Connection previews unavailable." };
	const preview = (command: GraphCommand) =>
		editor.previewGraphEdit({
			graphId,
			baseRevision: revision,
			commands: [command],
		});
	const conflicts = (choices: readonly { preview: EditPreview }[]) =>
		choices.some((c) => c.preview.status === "conflict");
	if (context.kind === "sources") {
		const choices = connectionsTo(graph, context.target).map((choice) => ({
			...choice,
			preview: preview(choice.command),
		}));
		return conflicts(choices)
			? { kind: "conflict" }
			: { kind: "sources", choices };
	}
	if (context.kind === "actions") {
		const choices = actionsOf(graph, context.nodeId, offers).map(
			({ offer, ...choice }) => ({
				...choice,
				preview:
					offer === true
						? preview(choice.command)
						: { status: "rejected" as const, message: offer.unavailable },
			}),
		);
		return conflicts(choices)
			? { kind: "conflict" }
			: { kind: "actions", choices };
	}
	const { producer, from } = context;
	if (from) {
		const binding = input(graph, from)?.binding;
		if (
			binding?.kind !== "connection" ||
			binding.source.nodeId !== producer.nodeId ||
			binding.source.portId !== producer.portId
		)
			return { kind: "unavailable", message: "Connection changed. Try again." };
	}
	const choices: TargetChoice[] = [];
	for (const node of graph.nodes)
		for (const port of node.inputs) {
			const target = { nodeId: node.id, portId: port.id };
			const command: TargetChoice["command"] = from
				? { kind: "swapInputs", first: from, second: target }
				: {
						kind: "setInput",
						target,
						binding: { kind: "connection", source: producer },
					};
			const planned = preview(command);
			if (planned.status === "conflict") return { kind: "conflict" };
			choices.push({
				target,
				name: node.name + "." + port.id,
				command,
				preview: planned,
			});
		}
	return { kind: "targets", choices };
}

/** One instance per menu or gesture. Cancel when it closes or changes document. */
export class DiscoveryCursor {
	private sequence = 0;
	private readonly backend: GraphDiscovery;
	private readonly read: () => GraphSnapshot | undefined;
	constructor(backend: GraphDiscovery, read: () => GraphSnapshot | undefined) {
		this.backend = backend;
		this.read = read;
	}
	cancel() {
		this.sequence++;
	}
	async query(
		context: DiscoveryContext,
		search?: ComponentSearch,
	): Promise<
		| (Pick<DiscoveryRequest, "graphId" | "revision"> & DiscoveryResult)
		| undefined
	> {
		const token = ++this.sequence;
		const graph = this.read();
		if (!graph) return;
		const { graphId, revision } = graph;
		const current = () => {
			const active = this.read();
			return (
				token === this.sequence &&
				graphId === active?.graphId &&
				revision === active.revision
			);
		};
		try {
			const result = await this.backend.discover({
				graphId,
				revision,
				context,
				...(search ? { search } : {}),
			});
			if (current()) return { ...result, graphId, revision };
		} catch (error) {
			if (current()) throw error;
		}
	}
}
