import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { projectResults } from "../../sdk/src/results.ts";
import { discoverMethods } from "./discovery.mjs";
import { createFixture, reportRetained } from "./fixture.mjs";
import { loadTooling, projectGraph } from "./graph.mjs";
import { openResults } from "./results.mjs";
import { failStartup, openSession } from "./session.mjs";
import { projectRoutes } from "./transport.mjs";

async function openProject(signal) {
	const engine = process.env.ENSO_BIN;
	const fixture = await createFixture(engine, signal);
	let session, view;
	const close = () => closeProject(view, session, fixture);
	try {
		session = await openSession({ engine, project: fixture.project, signal });
		const graph = await projectGraph(session.file.content, {
			graphId: randomUUID(),
			revision: 0,
			types: session.types,
		});
		view = await openResults(session);
		signal.throwIfAborted();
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
		return {
			get disconnected() {
				return session.closed || view.closed;
			},
			read: () => ({ graph, snapshot: { source, steps, logs: [] } }),
			discover: (query) => discoverMethods(session, graph, query),
			close,
		};
	} catch (error) {
		if (error?.enginePending) reportRetained(dirname(fixture.project));
		return failStartup(error, close);
	}
}
export function routes() {
	return projectRoutes(openProject);
}

export async function closeProject(view, session, fixture) {
	try {
		try {
			view?.close();
		} finally {
			await session?.close();
		}
	} catch (error) {
		if (error?.enginePending) reportRetained(dirname(fixture.project));
		else await fixture.close();
		throw error;
	}
	await fixture.close();
}
