import type { CallChoice } from "./calls";

type Signature = Pick<CallChoice, "arguments" | "defaults" | "name">;
export function startCall(op: Signature, names: readonly string[]) {
	const base = op.name || "step";
	let name = base;
	for (let i = 2; names.includes(name); i++) name = base + i;
	return {
		name,
		values: op.arguments.map((a, i) =>
			a.feeds?.includes(op.defaults?.[i] ?? "") ||
			a.editor === "feed" ||
			a.widget === "password"
				? ""
				: (op.defaults?.[i] ?? ""),
		),
	};
}
export function missingArguments(op: Signature, values: readonly string[]) {
	return op.arguments.flatMap((a, i) =>
		!a.optional && !values[i] ? [a.label] : [],
	);
}
/** Graph nodes are topologically ordered. Exclude this consumer and everything using it. */
export function argumentChoices(
	a: Argument,
	graph?: GraphSnapshot,
	consumer?: string,
): readonly string[] {
	if (a.outputChoicePrefix === undefined || !graph) return a.choices;
	const owner =
		consumer ??
		graph.nodes.find((n) => n.parameters?.arguments.includes(a))?.id;
	if (owner === undefined) return a.choices;
	const excluded = new Set([owner]);
	const choices: string[] = [];
	for (const node of graph.nodes) {
		if (
			node.id === owner ||
			node.inputs.some(
				(i) =>
					i.binding.kind === "connection" &&
					excluded.has(i.binding.source.nodeId),
			)
		) {
			excluded.add(node.id);
			continue;
		}
		if (node.outputs.length === 1 && node.outputs[0]?.type === a.type)
			choices.push(a.outputChoicePrefix + node.name);
	}
	return choices;
}
export function bindArgument(
	op: Signature,
	values: readonly string[],
	index: number,
	value: string,
	graph?: GraphSnapshot,
	consumer?: string,
) {
	const a = op.arguments[index];
	if (
		!a ||
		(a.editor === "feed" &&
			value &&
			!argumentChoices(a, graph, consumer).includes(value))
	)
		throw Error("Choose a compatible output.");
	const bound = feedName(a, value) ?? value;
	return values.map((v, i) => (index === i ? bound : v));
}

import { discoverGraph, type TargetChoice } from "./discovery";
import type { GraphSnapshot, PortRef } from "./graph";

type Argument = Signature["arguments"][number];
function feeds(a: Argument) {
	return a.feeds ?? (a.editor === "feed" ? a.choices : []);
}
// Match the source writer's trim only for a bare, eligible feed name.
function feedName(a: Argument, value: string) {
	const name =
		a.editor === "expression" && !/[\r\n]/.test(value) ? value.trim() : value;
	return feeds(a).includes(name) ? name : undefined;
}
export function feedPort(
	graph: GraphSnapshot,
	a: Argument | undefined,
	value: string,
): PortRef | undefined {
	if (!a) return;
	const name =
		a.outputChoicePrefix === undefined
			? feedName(a, value)
			: argumentChoices(a, graph).includes(value)
				? value.slice(a.outputChoicePrefix.length)
				: undefined;
	if (!name) return;
	const n = graph.nodes.find((n) => n.name === name);
	if (n?.outputs.length === 1 && n.outputs[0])
		return { nodeId: n.id, portId: n.outputs[0].id };
}
export function refreshFeed(
	graph: GraphSnapshot,
	a: Argument | undefined,
	port: PortRef | undefined,
	value: string,
) {
	if (!a) return value;
	const choices =
		a.outputChoicePrefix === undefined ? feeds(a) : argumentChoices(a, graph);
	if (!port)
		return a.editor === "feed" && !choices.includes(value) ? "" : value;
	const node = graph.nodes.find(
		(n) => n.id === port.nodeId && n.outputs.some((p) => p.id === port.portId),
	);
	if (!node) return "";
	const choice = (a.outputChoicePrefix ?? "") + node.name;
	return choices.includes(choice) ? choice : "";
}
/** Project editable argument slots into the same target discovery used by persisted ports. */
export function argumentTargets(
	graph: GraphSnapshot,
	producer: PortRef,
	calls: readonly {
		id: string;
		name: string;
		op: Signature;
		values?: readonly string[];
		stale?: boolean;
		revision?: number;
	}[],
): readonly TargetChoice[] {
	const source = graph.nodes.find((n) => n.id === producer.nodeId);
	if (!source) return [];
	const ports: import("./graph").GraphNode[] = calls
		.filter(
			(c) =>
				!c.stale && (c.revision === undefined || c.revision === graph.revision),
		)
		.map((c) => ({
			id: c.id,
			name: c.name,
			outputs: c.id === source.id ? source.outputs : [],
			inputs: c.op.arguments.flatMap((a, i) => {
				if (
					a.portId !== undefined ||
					a.outputChoicePrefix !== undefined ||
					(!a.feeds && a.editor !== "feed")
				)
					return [];
				const bound = feedPort(graph, a, c.values?.[i] ?? "");
				return [
					{
						id: a.label,
						type: a.type ?? "",
						role: "parameter" as const,
						required: !a.optional,
						binding: bound
							? { kind: "connection" as const, source: bound }
							: { kind: "unbound" as const },
					},
				];
			}),
		}));
	if (!ports.some((n) => n.id === source.id))
		ports.push({ ...source, inputs: [] });
	const result = discoverGraph(
		{ ...graph, nodes: ports },
		{
			graphId: graph.graphId,
			revision: graph.revision,
			context: { kind: "targets", producer },
		},
		{
			previewGraphEdit(edit) {
				const cmd = edit.commands[0];
				if (cmd?.kind !== "setInput")
					return { status: "rejected", message: "Choose an input." };
				const binding = ports
					.find((n) => n.id === cmd.target.nodeId)
					?.inputs.find((p) => p.id === cmd.target.portId)?.binding;
				if (
					binding?.kind === "connection" &&
					binding.source.nodeId === producer.nodeId &&
					binding.source.portId === producer.portId
				)
					return { status: "unchanged" };
				const c = calls.find((c) => c.id === cmd.target.nodeId);
				const a = c?.op.arguments.find((a) => a.label === cmd.target.portId);
				if (!a || !c || !feeds(a).includes(source.name))
					return {
						status: "rejected",
						message:
							source.name + " cannot connect to " + cmd.target.portId + ".",
					};
				return {
					status: "ready",
					description:
						"Connect " + source.name + " to " + c.name + "." + a.label,
					affected: [c.id],
				};
			},
		},
		() => [],
	);
	return result.kind === "targets" ? result.choices : [];
}
