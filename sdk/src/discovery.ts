import type { EditPreview, GraphCommand, GraphEditor } from "./edits";
import type { GraphSnapshot, PortRef } from "./graph";
import type { ComponentInfo } from "./index";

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
	  };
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
	| { readonly kind: "targets"; readonly choices: readonly TargetChoice[] };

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

/** Run on the backend side of the boundary. One request serves the entire gesture. */
export function discoverGraph(
	graph: GraphSnapshot | undefined,
	request: DiscoveryRequest,
	editor: Pick<GraphEditor, "previewGraphEdit"> | undefined,
	components: (context: ComponentContext) => readonly ComponentDescriptor[],
): DiscoveryResult {
	const { graphId, revision, context } = request;
	if (!graph || graph.graphId !== graphId || graph.revision !== revision)
		return { kind: "conflict" };
	if (
		(context.kind === "append" || context.kind === "targets") &&
		(!context.producer || !outputExists(graph, context.producer))
	)
		return { kind: "unavailable", message: "Output unavailable." };
	if (context.kind === "insert" && !input(graph, context.target))
		return { kind: "unavailable", message: "Input unavailable." };
	if (context.kind !== "targets")
		return withProducer(context, {
			kind: "components",
			components: components(context),
		});
	if (!editor)
		return { kind: "unavailable", message: "Connection previews unavailable." };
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
			const preview = editor.previewGraphEdit({
				graphId,
				baseRevision: revision,
				commands: [command],
			});
			if (preview.status === "conflict") return { kind: "conflict" };
			choices.push({
				target,
				name: node.name + "." + port.id,
				command,
				preview,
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
