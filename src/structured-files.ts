import {
	createStudioSession,
	StructuredGraph,
	type StudioSession,
	structuredSession,
} from "@analytics-studio/sdk";

function read(text: string) {
	try {
		return StructuredGraph.open(text);
	} catch (cause) {
		throw Error("Invalid graph file. Your graph is unchanged.", { cause });
	}
}
/** Present a graph, with what Studio can save and open for it. */
function present(graph: StructuredGraph): StudioSession {
	return createStudioSession({
		...structuredSession(graph),
		files: {
			storageKey: "studio.structured",
			fileName: "workflow.graph.json",
			serialize: () => graph.save(),
			prepare(text) {
				const next = read(text);
				return { open: async () => present(next) };
			},
		},
	});
}
/** Start an empty Structured graph. */
export const openStructured = async () =>
	present(
		StructuredGraph.create(
			crypto.getRandomValues(new Uint32Array(4)).join("-"),
		),
	);
