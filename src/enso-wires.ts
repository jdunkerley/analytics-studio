import type {
	EditPreview,
	GraphCommand,
	GraphSnapshot,
	PortRef,
} from "@analytics-studio/sdk";

export function isPasswordArgument(label: string) {
	return /(?:^|_)password$/i.test(label);
}

type WireCommand = Extract<GraphCommand, { kind: "setInput" | "swapInputs" }>;
type Replacement = { target: PortRef; before: string; after: string };

// Derive both sides from the confirmed graph. The writer never trusts names from the request.
export function planWire(
	graph: GraphSnapshot,
	command: WireCommand,
): EditPreview & { replacements?: Replacement[] } {
	const reject = (message: string) => ({
		status: "rejected" as const,
		message,
	});
	if (!graph.capabilities?.connect || !graph.capabilities.editSource)
		return reject("Connections are read-only.");
	function resolve(target: PortRef) {
		const node = graph.nodes.find((n) => n.id === target?.nodeId);
		const input = node?.inputs.find((i) => i.id === target.portId);
		if (!node || !input || input.binding.kind !== "connection") return;
		const source = input.binding.source;
		const before = graph.nodes.find((n) => n.id === source.nodeId);
		if (!before) return;
		return { node, input, target, source, before };
	}
	const first = resolve(
		command.kind === "setInput" ? command.target : command.first,
	);
	if (!first) return reject("Choose a connected input.");
	const second =
		command.kind === "swapInputs" ? resolve(command.second) : undefined;
	const source =
		command.kind === "setInput" && command.binding?.kind === "connection"
			? command.binding.source
			: second?.source;
	if (!source) return reject("Choose a connected output.");
	const moves: [typeof first, PortRef][] = [[first, source]];
	if (second) moves.push([second, first.source]);
	const replacements: Replacement[] = [];
	const labels: string[] = [];
	for (const [{ node, input, target, before }, ref] of moves) {
		const producer = graph.nodes.find((n) => n.id === ref.nodeId);
		const output = producer?.outputs.find((p) => p.id === ref.portId);
		if (!producer || !output) return reject("Output unavailable.");
		if (graph.nodes.indexOf(producer) >= graph.nodes.indexOf(node))
			return reject(
				"Choose an earlier output to avoid a forward reference or cycle.",
			);
		if (producer.id === before.id) return { status: "unchanged" };
		if (input.id.startsWith("#") && !input.compatibleSources)
			return reject(
				"Cannot identify this positional argument. Edit it in Code.",
			);
		if (isPasswordArgument(input.id))
			return reject("Secure binding unavailable.");
		if (
			input.compatibleSources
				? !input.compatibleSources.includes(producer.id)
				: output.type !== input.type
		)
			return reject(
				producer.name +
					" cannot connect to " +
					node.name +
					"." +
					input.id +
					".",
			);

		replacements.push({ target, before: before.name, after: producer.name });
		labels.push(producer.name + " → " + node.name + "." + input.id);
	}
	return {
		status: "ready",
		description: labels.join(" · "),
		affected: [...new Set(replacements.map((r) => r.target.nodeId))],
		replacements,
	};
}
