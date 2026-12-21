import { randomUUID } from "node:crypto";
import { projectResults } from "../../sdk/src/results.ts";
import { createFixture } from "./fixture.mjs";
import { loadTooling, projectGraph } from "./graph.mjs";
import { openResults } from "./results.mjs";
import { openSession } from "./session.mjs";
import { projectRoutes } from "./transport.mjs";

async function openProject(signal) {
	const engine = process.env.ENSO_BIN;
	const fixture = await createFixture(engine, signal);
	let session, view;
	async function close() {
		try {
			view?.close();
		} finally {
			try {
				await session?.close();
			} finally {
				await fixture.close();
			}
		}
	}
	try {
		session = await openSession({ engine, project: fixture.project, signal });
		const graph = await projectGraph(session.file.content, {
			graphId: randomUUID(),
			revision: 0,
			types: session.types,
		});
		view = await openResults(session);
		signal.throwIfAborted();
		signal.addEventListener("abort", () => view.close(), { once: true });
		const results = projectResults(graph, await view.read(graph, signal));
		const previews = new Map(
			results.outputs.map(({ output, preview }) => [output.nodeId, preview]),
		);
		const { file } = await loadTooling();
		const source = file.splitFileContents(session.file.content).code;
		const steps = graph.nodes.map(({ id, name, expression, inputs }) => {
			const result = previews.get(id);
			if (!result) throw Error("Result unavailable.");
			return {
				id,
				name,
				expression,
				result,
				bindings: inputs.map((input) => {
					const stepId = input.binding.source.nodeId;
					return {
						argument: input.id,
						stepId,
						kind: previews.get(stepId).kind,
					};
				}),
			};
		});
		return { read: () => ({ source, steps, logs: [] }), close };
	} catch (error) {
		await close();
		throw error;
	}
}
export function routes() {
	return projectRoutes(openProject);
}
