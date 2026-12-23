import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { projectResults } from "../../sdk/src/results.ts";
import { appendMethod } from "./append.mjs";
import { plan, supported } from "./commands.mjs";
import { discoverMethods } from "./discovery.mjs";
import { replaceSource } from "./edit.mjs";
import { createFixture, reportRetained } from "./fixture.mjs";
import {
	editSource,
	executionSource,
	loadTooling,
	projectGraph,
} from "./graph.mjs";
import { openResults } from "./results.mjs";
import { failStartup, openSession } from "./session.mjs";
import { projectRoutes } from "./transport.mjs";

export async function prepareEdit(previous, command, descriptor) {
	const { name, producer, values } = command;

	let content;
	try {
		content =
			command.kind === "create" && producer
				? await appendMethod(previous, {
						producerId: producer.nodeId,
						descriptor,
						name,
						values,
					})
				: await editSource(previous, command);
		if (content === previous) return { status: "unchanged" };
		return { status: "ready", content: await executionSource(content) };
	} catch (error) {
		return {
			status: "rejected",
			message: error.message || "Invalid workflow.",
		};
	}
}
async function openProject(signal, saved, save, editable) {
	const engine = process.env.ENSO_BIN;
	const fixture = await createFixture(engine, signal, saved);
	let session, view;
	const close = () => closeProject(view, session, fixture);
	try {
		session = await openSession({
			engine,
			project: fixture.project,
			signal,
			editable,
		});
		view = await openResults(session);
		signal.throwIfAborted();
		const graphId = randomUUID();
		async function project(revision, content = session.file.content) {
			const graph = await projectGraph(content, {
				graphId,
				revision,
				types: session.types,
			});
			if (editable)
				Object.assign(graph.capabilities, {
					rename: true,
					setExpression: true,
					createSource: true,
					editSource: true,
				});
			const results = projectResults(graph, await view.read(graph, signal));
			const previews = new Map(
				results.outputs.map(({ output, preview }) => [output.nodeId, preview]),
			);
			const { file } = await loadTooling();
			const source = file.splitFileContents(content).code;
			const steps = graph.nodes.map(
				({ id, name, expression, inputs, member, range }) => {
					const result = previews.get(id);
					if (!result) throw Error("Result unavailable.");
					return {
						id,
						name,
						expression,
						...(member && { member }),
						range,
						result,
						bindings: inputs.map((input) => {
							const stepId = input.binding.source.nodeId;
							return {
								argument: input.id,
								offset: 0,
								stepId,
								kind: previews.get(stepId).kind,
							};
						}),
					};
				},
			);
			return { graph, snapshot: { source, steps, logs: [] } };
		}
		const past = [],
			future = [];
		let state = await project(0);
		async function verifyRestored() {
			const restored = await project(state.graph.revision);
			if (!isDeepStrictEqual(restored, state))
				throw Error(
					"Restored project differs from the last confirmed revision.",
				);
		}
		async function apply(content) {
			let candidate;
			await replaceSource(
				session,
				content,
				verifyRestored,
				async () => {
					candidate = await project(state.graph.revision + 1, content);
				},
				save,
			);
			state = candidate;
		}
		function history() {
			return { canUndo: past.length > 0, canRedo: future.length > 0 };
		}
		let busy = false;
		return {
			get disconnected() {
				return session.closed || view.closed;
			},
			read: () => ({ ...state, ...history() }),
			async history(action, request) {
				if (
					busy ||
					request.graphId !== state.graph.graphId ||
					request.baseRevision !== state.graph.revision
				)
					return { status: "conflict", revision: state.graph.revision };
				const [from, to] = action === "undo" ? [past, future] : [future, past];
				if (!from.length) return { status: "unchanged" };
				busy = true;
				try {
					const previous = session.file.content;
					await apply(await executionSource(from.at(-1)));
					from.pop();
					to.push(previous);
					return {
						status: "committed",
						description: action,
						affected: [],
						revision: state.graph.revision,
						...state,
						...history(),
					};
				} finally {
					busy = false;
				}
			},
			discover(query) {
				const result = discoverMethods(session, state.graph, query);
				for (const d of result.components ?? []) {
					if (!supported(d, query.context.kind === "source"))
						d.unavailable =
							"This method can be inspected but cannot run in this project.";
				}
				return result;
			},
			async commit(edit) {
				if (busy)
					return { status: "rejected", message: "An edit is in progress." };
				const check = plan(session, state.graph, edit);
				if (check.status !== "ready") return check;
				busy = true;
				try {
					const command = edit.commands[0];
					const previous = session.file.content;
					const { name } = command;
					const prepared = await prepareEdit(
						previous,
						command,
						check.descriptor,
					);
					if (prepared.status !== "ready") return prepared;
					await apply(prepared.content);
					past.push(previous);
					future.length = 0;
					const added = state.graph.nodes.find((n) => n.name === name);
					return {
						status: "committed",
						revision: state.graph.revision,
						description: check.description,
						affected: added ? [added.id] : check.affected,
						...history(),
						...state,
					};
				} finally {
					busy = false;
				}
			},
			close,
		};
	} catch (error) {
		if (error?.enginePending) reportRetained(dirname(fixture.project));
		return failStartup(error, close);
	}
}
export function temporaryProjects(open) {
	// Keep only confirmed modules, never unexecuted drafts or client paths.
	const saved = new Map();
	const start = (signal, key) =>
		open(signal, saved.get(key), (content) => {
			if (signal.aborted) return;
			saved.delete(key);
			saved.set(key, content);
			if (saved.size > 8) saved.delete(saved.keys().next().value);
		});
	return Object.assign(start, { saved: (key) => saved.get(key) });
}
export function routes(editable = false) {
	const projects = temporaryProjects((signal, saved, save) =>
		openProject(signal, saved, save, editable),
	);
	return projectRoutes(projects, async (key) => {
		const content = projects.saved(key);
		if (content === undefined) return;
		const { file } = await loadTooling();
		return file.splitFileContents(content).code;
	});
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
