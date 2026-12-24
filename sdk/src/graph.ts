/** Node IDs are scoped to a graph. Port IDs are local to a node and direction. */
export interface PortRef {
	readonly nodeId: string;
	readonly portId: string;
}

/** Reserved argument tokens keep Boolean literals distinct from named output feeds. */
export const booleanArgument = {
	true: "boolean:true",
	false: "boolean:false",
} as const;

export type GraphBinding =
	| { readonly kind: "connection"; readonly source: PortRef }
	| {
			readonly kind: "literal";
			readonly value: string | number | boolean | null;
	  }
	| { readonly kind: "expression"; readonly text: string }
	| { readonly kind: "default" | "unbound" | "missing" };

export interface GraphPort {
	readonly id: string;
	/** Type names and compatibility rules belong to the adapter. */
	readonly type: string;
	/** What to call the type on screen. Omit to show the last part of `type`. Empty when
	 * `type` only names the kind of result. */
	readonly typeName?: string;
}

export interface GraphInput extends GraphPort {
	/** Compatible upstream node IDs for single-output producers, when known. */
	readonly compatibleSources?: readonly string[];
	readonly role: "primary" | "secondary" | "parameter";
	readonly required: boolean;
	/** A step can be inserted on this connection, so its wire shows a **+**. */
	readonly insertable?: boolean;
	readonly binding: GraphBinding;
}

export interface GraphNode {
	readonly id: string;
	readonly name: string;
	/** Kind of step to show on the card when it has no expression. */
	readonly label?: string;
	readonly expression?: string;
	/** Current call supports argument discovery. */
	readonly parameters?: import("./discovery").ComponentDescriptor;
	readonly inputs: readonly GraphInput[];
	readonly outputs: readonly GraphPort[];
}

export interface GraphSnapshot {
	readonly graphId: string;
	readonly revision: number;
	readonly capabilities: {
		readonly source: boolean;
		readonly execution: boolean;
		readonly history: boolean;
		/** Source visibility alone grants no editing rights. */
		readonly rename?: boolean;
		readonly setExpression?: boolean;
		readonly createSource?: boolean;
		readonly editSource?: boolean;
		readonly connect?: boolean;
	};
	/** Stable dependency order. Each producer precedes every use. */
	readonly nodes: readonly GraphNode[];
}

/** The output of a node that has exactly one. */
export function singleOutput(graph: GraphSnapshot, nodeId: string): PortRef {
	const outputs = graph.nodes.find((n) => n.id === nodeId)?.outputs;
	const output = outputs?.[0];
	if (!output || outputs?.length !== 1) throw Error("Choose one output.");
	return { nodeId, portId: output.id };
}

export interface GraphEdge {
	readonly source: PortRef;
	readonly target: PortRef;
}

/** Derive edges and check structural invariants before exposing a snapshot. */
export function graphEdges(graph: GraphSnapshot): readonly GraphEdge[] {
	if (
		!graph.graphId ||
		!Number.isSafeInteger(graph.revision) ||
		graph.revision < 0
	)
		throw Error("Invalid graph identity or revision.");
	const outputs = new Map<string, Set<string>>();
	const edges: GraphEdge[] = [];
	for (const node of graph.nodes) {
		if (!node.id || outputs.has(node.id))
			throw Error("Missing or duplicate node ID.");
		const inputs = new Set<string>();
		let primary = false;
		for (const input of node.inputs) {
			if (!input.id || inputs.has(input.id))
				throw Error("Missing or duplicate input ID.");
			inputs.add(input.id);
			if (input.role === "primary") {
				if (primary) throw Error("Multiple primary inputs.");
				primary = true;
			}
			if (input.required && input.binding.kind === "unbound")
				throw Error("Required input is unbound.");
			if (
				input.binding.kind === "literal" &&
				typeof input.binding.value === "number" &&
				!Number.isFinite(input.binding.value)
			)
				throw Error("Numeric literals must be finite.");
			if (input.binding.kind !== "connection") continue;
			const { source } = input.binding;
			if (!outputs.get(source.nodeId)?.has(source.portId))
				throw Error("Expected an existing output on an earlier node.");
			edges.push({ source, target: { nodeId: node.id, portId: input.id } });
		}
		const ids = new Set(node.outputs.map((o) => o.id));
		if (ids.has("") || ids.size !== node.outputs.length)
			throw Error("Missing or duplicate output ID.");
		outputs.set(node.id, ids);
	}
	return edges;
}
