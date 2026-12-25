import type {
	GraphCommand,
	GraphEdit,
	GraphNode,
	GraphSnapshot,
	PortRef,
	SessionCapabilities,
} from "@analytics-studio/sdk";

// Preserve graph identity and revision from the gesture that produced the command.
export function request(
	graph: GraphSnapshot,
	...commands: GraphCommand[]
): GraphEdit {
	return { graphId: graph.graphId, baseRevision: graph.revision, commands };
}
/** Where a step can be inserted on a card, if anywhere, and why not now. The first table
 * of a card has a wire with a **+**. Name another input to ask about that one. */
export function insertion(
	node: GraphNode | undefined,
	{ insert }: Pick<SessionCapabilities, "insert">,
	portId?: string,
) {
	const port = node?.inputs.find((p) =>
		portId === undefined ? p.role === "primary" : p.id === portId,
	);
	if (!node || !port?.insertable || !insert) return;
	return {
		target: { nodeId: node.id, portId: port.id },
		reason: insert === true ? undefined : insert.unavailable,
	};
}
/** What the menus of a card ask the canvas to do. `from` is the control that was used. It
 * gets the focus back if it is still there. */
export interface CardEdits {
	/** Commit one command. Resolves with whether it happened. `tell` shows the reason if it
	 * did not, and returns false if its menu has gone. Then the canvas shows it. */
	act(
		command: GraphCommand,
		graph: GraphSnapshot,
		tell: (reason: string) => boolean,
		from?: HTMLElement | null,
	): Promise<boolean>;
	/** Choose a step to insert on an input. */
	insert(target: PortRef, from: HTMLButtonElement): void;
	/** Open the menu of an input. */
	input(target: PortRef, from: HTMLButtonElement): void;
}
/** Whether the project offers no way at all to change it. */
export function readOnly({
	code,
	execution: _runs,
	history: _undoes,
	...edits
}: SessionCapabilities) {
	return code !== "draft" && !Object.values(edits).some(Boolean);
}
