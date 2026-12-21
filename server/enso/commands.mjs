import { argumentsFor, identifier } from "./append.mjs";
import { discoverMethods } from "./discovery.mjs";

// Discovery is broad. Only permit the two tested, pure table operations
// to execute in the disposable fixture. Never interpret client source.
export function supported(d) {
	return (
		d.category === "Standard.Table.Table" &&
		d.aliases[0] === "Standard.Table.Table.Table" &&
		["take", "row_count"].includes(d.name)
	);
}
export function plan(session, graph, edit) {
	if (edit.graphId !== graph.graphId || edit.baseRevision !== graph.revision)
		return { status: "conflict", revision: graph.revision };
	const command =
		Array.isArray(edit.commands) && edit.commands.length === 1
			? edit.commands[0]
			: undefined;
	if (command?.kind !== "create" || !command.producer)
		return { status: "rejected", message: "Choose one method and a receiver." };
	const { producer, operationId, name, values } = command;
	const current = discoverMethods(session, graph, {
		graphId: graph.graphId,
		revision: graph.revision,
		context: { kind: "append", producer },
	});
	const descriptor = current.components?.find((d) => d.key === operationId);
	if (!descriptor || !supported(descriptor))
		return { status: "rejected", message: "This method cannot be run here." };
	try {
		identifier(name);
		if (graph.nodes.some((n) => n.name === name))
			throw Error("Name already exists.");
		argumentsFor(descriptor.arguments, values);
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
