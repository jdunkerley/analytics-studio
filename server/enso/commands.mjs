import { discoverGraph } from "../../sdk/src/discovery.ts";
import {
	argumentsFor,
	identifier,
	validateAppend,
} from "../../src/enso-append.ts";
import { planWire } from "../../src/enso-wires.ts";

import { callChoices, discoverMethods, wireSources } from "./discovery.mjs";
import { validateLiteral } from "./literals.mjs";

export function supported(d, source = false) {
	return (
		d.qualifiedName === "Standard.Table.Table." + d.name &&
		d.aliases[0] === "Standard.Table.Table.Table" &&
		(source
			? d.name === "new" &&
				d.arguments.length === 1 &&
				d.arguments[0].label === "columns" &&
				d.arguments[0].type ===
					"Standard.Base.Data.Vector.Vector Standard.Base.Data.Vector.Vector | Standard.Table.Column.Column"
			: ["take", "row_count"].includes(d.name))
	);
}
// The restricted sample can only change the integer on an existing take call.
export function restrictedTake(node, receiver, d) {
	if (
		!receiver ||
		!d ||
		!supported(d) ||
		d.name !== "take" ||
		d.arguments.length !== 1 ||
		node?.call?.callee !== receiver.name + ".take" ||
		node.call.args.length > 1
	)
		return;
	const raw = node.call.args[0]?.code ?? "";
	const value =
		raw.startsWith("(-") && raw.endsWith(")") ? raw.slice(1, -1) : raw;
	try {
		argumentsFor(d.arguments, [value]);
	} catch {
		return;
	}
	return {
		...d,
		arguments: [
			{ ...d.arguments[0], choices: [], widget: "integer", literal: true },
		],
		defaults: [value],
	};
}
export function discover(session, graph, query) {
	if (query.context?.kind !== "targets")
		return discoverMethods(session, graph, query);
	return discoverGraph(
		graph,
		query,
		{ previewGraphEdit: (edit) => plan(session, graph, edit) },
		() => [],
	);
}
export function plan(session, graph, edit) {
	if (edit.graphId !== graph.graphId || edit.baseRevision !== graph.revision)
		return { status: "conflict", revision: graph.revision };
	const command =
		Array.isArray(edit.commands) && edit.commands.length === 1
			? edit.commands[0]
			: undefined;
	if (command?.kind === "setInput" || command?.kind === "swapInputs") {
		const affected =
			command.kind === "setInput"
				? [command.target?.nodeId]
				: [command.first?.nodeId, command.second?.nodeId];
		// Suggestions can change without a new graph revision. Re-resolve only
		// the targeted calls, leaving the confirmed projection untouched.
		const snapshot = session.snapshot;
		const current = {
			...graph,
			nodes: graph.nodes.map((node) => {
				if (!node.call || !affected.includes(node.id)) return node;
				return {
					...node,
					inputs: node.inputs.map((input) => ({
						...input,
						// During recovery known exclusions still apply.
						compatibleSources:
							!snapshot &&
							(input.id === "self" || !input.compatibleSources?.length)
								? input.compatibleSources?.filter(
										(id) =>
											graph.nodes.find((n) => n.id === id)?.outputs[0]?.type ===
											input.type,
									)
								: undefined,
					})),
				};
			}),
		};
		if (snapshot) {
			const project = wireSources(snapshot, current);
			for (const node of current.nodes) {
				if (node.call && affected.includes(node.id))
					project(node, callChoices({ snapshot }, current, node)?.[0]);
			}
		}
		return planWire(current, command);
	}
	const capabilities = graph.capabilities;
	const nonempty = (s) => typeof s === "string" && s.trim().length > 0;
	if (
		command?.kind === "setSource" &&
		capabilities?.editSource &&
		nonempty(command.source)
	)
		return { status: "ready", description: "Apply source", affected: [] };
	if (command && graph.nodes.some((n) => n.id === command.nodeId)) {
		if (
			command.kind === "rename" &&
			capabilities?.rename &&
			nonempty(command.name)
		)
			return {
				status: "ready",
				description: "Rename step",
				affected: [command.nodeId],
			};
		if (
			command.kind === "setExpression" &&
			capabilities?.setExpression &&
			nonempty(command.expression)
		)
			return {
				status: "ready",
				description: "Edit expression",
				affected: [command.nodeId],
			};
	}
	if (command?.kind === "configure" && !capabilities?.editSource) {
		const node = graph.nodes.find((n) => n.id === command.nodeId);
		const source = node?.inputs?.find((i) => i.id === "self")?.binding.source;
		const receiver = graph.nodes.find((n) => n.id === source?.nodeId);
		if (
			source &&
			source.nodeId === command.producer?.nodeId &&
			source.portId === command.producer?.portId
		) {
			const result = discoverMethods(session, graph, {
				graphId: graph.graphId,
				revision: graph.revision,
				context: { kind: "append", producer: source },
			});
			const descriptor = restrictedTake(
				node,
				receiver,
				result.components?.find((d) => d.key === command.operationId),
			);
			if (descriptor) {
				try {
					argumentsFor(descriptor.arguments, command.values);
					if (command.values.some((v) => typeof v !== "string"))
						throw Error("Expected an integer.");
					return {
						status: "ready",
						description: "Update take",
						affected: [node.id],
						descriptor,
						callee: node.call.callee,
					};
				} catch (error) {
					return { status: "rejected", message: error.message };
				}
			}
		}
		return { status: "rejected", message: "Choose an existing take call." };
	}
	if (
		(command?.kind !== "create" &&
			!(command?.kind === "configure" && capabilities?.editSource)) ||
		(!command.producer && !capabilities?.createSource)
	)
		return { status: "rejected", message: "Choose one method and a receiver." };
	const { producer, operationId, name, values } = command;
	const current = discoverMethods(session, graph, {
		graphId: graph.graphId,
		revision: graph.revision,
		context: {
			...(producer ? { kind: "append", producer } : { kind: "source" }),
			configureNodeId:
				command.kind === "configure" ? command.nodeId : undefined,
		},
	});
	const descriptor = current.components?.find((d) => d.key === operationId);
	if (
		!descriptor ||
		descriptor.unavailable ||
		(!capabilities?.editSource && !supported(descriptor, !producer))
	)
		return { status: "rejected", message: "This method cannot be run here." };
	try {
		if (graph.capabilities?.editSource) {
			const existing =
				command.kind === "configure"
					? graph.nodes.find((n) => n.id === command.nodeId)
					: undefined;
			if (command.kind === "configure" && !existing)
				throw Error("Unknown card.");
			if (!existing) {
				identifier(name);
				if (graph.nodes.some((n) => n.name === name))
					throw Error("Name already exists.");
			}
			if (!Array.isArray(values) || values.length > descriptor.arguments.length)
				throw Error("Unexpected arguments.");
			for (const [i, arg] of descriptor.arguments.entries()) {
				const value = values[i] ?? "";
				if (typeof value !== "string") throw Error("Invalid argument.");
				if (value === "") {
					if (!arg.optional) throw Error("Enter " + arg.label + ".");
					continue;
				}
				if (
					(arg.editor === "feed" && !arg.choices.includes(value)) ||
					((!existing || value !== descriptor.defaults[i]) &&
						graph.nodes.some((n) => n.name === value.trim()) &&
						!arg.feeds?.includes(value.trim()))
				)
					throw Error("Choose a compatible input for " + arg.label + ".");
				validateLiteral(arg, value);
				if (arg.widget === "password")
					throw Error("Secure binding unavailable.");
				if (
					arg.editor === "text" &&
					!arg.feeds?.includes(value) &&
					typeof JSON.parse(value) !== "string"
				)
					throw Error("Expected text.");
			}
			return {
				status: "ready",
				description: existing ? "Update arguments" : "Add " + descriptor.label,
				affected: existing ? [existing.id] : [],
				descriptor,
				callee: producer
					? graph.nodes.find((n) => n.id === producer.nodeId).name +
						"." +
						descriptor.name
					: descriptor.label,
			};
		}
		validateAppend(graph.nodes, name, descriptor.arguments, values, !producer);
	} catch (error) {
		return { status: "rejected", message: error.message };
	}
	return {
		status: "ready",
		description: "Add " + descriptor.label,
		affected: [],
		descriptor,
	};
}
