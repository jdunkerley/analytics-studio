import { validateAppend } from "../../src/enso-append.ts";
import { discoverMethods } from "./discovery.mjs";

export function supported(d, source = false) {
	return (
		d.category === "Standard.Table.Table" &&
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
export function plan(session, graph, edit) {
	if (edit.graphId !== graph.graphId || edit.baseRevision !== graph.revision)
		return { status: "conflict", revision: graph.revision };
	const command =
		Array.isArray(edit.commands) && edit.commands.length === 1
			? edit.commands[0]
			: undefined;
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
	if (
		command?.kind !== "create" ||
		(!command.producer && !capabilities?.createSource)
	)
		return { status: "rejected", message: "Choose one method and a receiver." };
	const { producer, operationId, name, values } = command;
	const current = discoverMethods(session, graph, {
		graphId: graph.graphId,
		revision: graph.revision,
		context: producer ? { kind: "append", producer } : { kind: "source" },
	});
	const descriptor = current.components?.find((d) => d.key === operationId);
	if (!descriptor || !supported(descriptor, !producer))
		return { status: "rejected", message: "This method cannot be run here." };
	try {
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
