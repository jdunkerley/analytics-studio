import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { projectResults } from "../../sdk/src/results.ts";
import { appendMethod } from "./append.mjs";
import { discover, plan, restrictedTake, supported } from "./commands.mjs";
import { controlQueries } from "./controls.mjs";
import { callChoices, wireSources } from "./discovery.mjs";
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

export async function prepareEdit(previous, command, check, editable) {
	const { name, producer, values } = command;

	let content;
	try {
		content =
			!editable && command.kind === "create" && producer
				? await appendMethod(previous, {
						producerId: producer.nodeId,
						descriptor: check.descriptor,
						name,
						values,
					})
				: await editSource(previous, command, check);
		if (content === previous) return { status: "unchanged" };
		return { status: "ready", content: await executionSource(content) };
	} catch (error) {
		return {
			status: "rejected",
			message: error.message || "Invalid workflow.",
		};
	}
}
// Discovery metadata can change independently of the source and results.
export function sameProjection(before, after) {
	const confirmed = ({ graph, ...state }) => ({
		...state,
		graph: {
			...graph,
			nodes: graph.nodes.map(({ parameters, inputs, ...node }) => ({
				...node,
				inputs: inputs?.map(({ compatibleSources, ...input }) => input),
			})),
		},
	});
	return isDeepStrictEqual(confirmed(before), confirmed(after));
}
export function controlRefresh(session, projectControls) {
	let version = 0;
	session.on("search/suggestionsDatabaseUpdates", () => {
		version++;
	});
	// Late component groups change what the picker shows without an update event.
	const stamp = () => version + "/" + session.suggestionVersion;
	const seen = new WeakMap();
	function configure(graph) {
		if (!session.snapshot) return;
		projectControls(graph);
		seen.set(graph, stamp());
	}
	return {
		configure,
		status(graph, revision, busy) {
			if (
				busy ||
				graph.revision !== revision ||
				seen.get(graph) === stamp() ||
				!session.snapshot
			)
				return;
			configure(graph);
			return { graph };
		},
	};
}
async function openProject(signal, saved, save, editable, blank) {
	const engine = process.env.ENSO_BIN;
	const fixture = await createFixture(
		engine,
		signal,
		saved,
		undefined,
		blank && editable,
	);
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
		const controls = controlRefresh(session, (graph) => {
			const projectSources = editable
				? wireSources(session.snapshot, graph)
				: undefined;
			for (const node of graph.nodes) {
				if (!node.call) continue;
				delete node.parameters;
				for (const input of node.inputs) delete input.compatibleSources;
				const producer = node.inputs.find((input) => input.id === "self")
					?.binding.source;
				if (!editable && !producer) continue;
				const choices = callChoices(session, graph, node);
				const descriptor = editable
					? choices?.[0]
					: restrictedTake(
							node,
							graph.nodes.find((n) => n.id === producer.nodeId),
							choices?.find((d) => supported(d) && d.name === "take"),
						);
				projectSources?.(node, descriptor);
				descriptor?.arguments.forEach((arg, i) => {
					if (arg.file)
						arg.file.name = fixture.files.label(descriptor.defaults[i]);
				});
				if (descriptor?.arguments.length && !descriptor.unavailable)
					node.parameters = descriptor;
			}
		});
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
					connect: true,
				});
			controls.configure(graph);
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
								offset: input.offset ?? 0,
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
			if (!sameProjection(restored, state))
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
				(content) => save({ content, files: fixture.files.snapshot(content) }),
			);
			state = candidate;
		}
		async function restoreHistory() {
			if (!fixture.files.needsRestore) return;
			try {
				await fixture.files.prune([session.file.content, ...past, ...future]);
			} catch {
				return {
					status: "rejected",
					message: "Cannot restore CSV history. Free space and try again.",
				};
			}
		}
		function history() {
			return {
				historyPosition: past.length,
				canUndo: past.length > 0,
				canRedo: future.length > 0,
			};
		}
		let busy = false;
		const live = controlQueries(session, view, () => state.graph);
		return {
			get disconnected() {
				return session.closed || view.closed;
			},
			get controlVersion() {
				return session.controlVersion;
			},
			read: () => ({
				...state,
				...history(),
				controlVersion: session.controlVersion,
			}),
			status: ({ revision }) => controls.status(state.graph, revision, busy),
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
					await live.cancel();
					const previous = session.file.content;
					const failure = await restoreHistory();
					if (failure) return failure;
					await apply(await executionSource(from.at(-1)));
					from.pop();
					to.push(previous);
					return {
						status: "committed",
						description: action,
						affected: [],
						revision: state.graph.revision,
						controlVersion: session.controlVersion,
						...state,
						...history(),
					};
				} finally {
					busy = false;
				}
			},
			discover(query, signal) {
				if (query.controls)
					return busy || !editable
						? { kind: "unavailable", message: "Controls unavailable." }
						: live.read(query, signal);
				const result = discover(session, state.graph, query);
				if (result.kind === "components" && !query.search)
					result.version =
						session.suggestionVersion ?? session.snapshot?.currentVersion;
				for (const d of result.components ?? []) {
					if (
						!editable &&
						!d.unavailable &&
						!supported(d, query.context.kind === "source")
					)
						d.unavailable =
							"This method can be inspected but cannot run in this project.";
				}
				return result;
			},
			async commit(edit, upload) {
				if (busy)
					return { status: "rejected", message: "An edit is in progress." };
				const check = plan(session, state.graph, edit);
				if (check.status !== "ready") return check;
				busy = true;
				try {
					await live.cancel();
					const failure = await restoreHistory();
					if (failure) return failure;
					let command = edit.commands[0];
					if (upload) {
						const { index, name, bytes } = upload;
						if (
							!editable ||
							!["create", "configure"].includes(command.kind) ||
							!check.descriptor?.arguments[index]?.file ||
							command.values[index] !== "Selected CSV"
						)
							return {
								status: "rejected",
								message: "Choose a supported file argument.",
							};
						const values = [...command.values];
						try {
							values[index] = await fixture.files.add(name, bytes, [
								...past,
								session.file.content,
								...values,
							]);
						} catch (error) {
							return {
								status: "rejected",
								message: error.code
									? "Could not copy the CSV into this project."
									: error.message,
							};
						}
						command = { ...command, values };
					}
					const previous = session.file.content;
					const { name } = command;
					const prepared = await prepareEdit(
						previous,
						command,
						check,
						editable,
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
						controlVersion: session.controlVersion,
						...history(),
						...state,
					};
				} finally {
					await fixture.files
						.prune([session.file.content, ...past, ...future])
						.catch(() =>
							console.warn("Could not remove an unused project file."),
						);
					busy = false;
				}
			},
			async close() {
				await live.cancel();
				await close();
			},
		};
	} catch (error) {
		if (error?.enginePending) reportRetained(dirname(fixture.project));
		return failStartup(error, close);
	}
}
export function temporaryProjects(open) {
	// Keep only confirmed modules, never unexecuted drafts or client paths.
	const saved = new Map();
	// The routes run one session at a time.
	let latest;
	const start = (signal, key, blank) => {
		latest = signal;
		return open(
			signal,
			saved.get(key),
			(content) => {
				// A closing session can still save, but never over a newer session.
				if (latest !== signal) return;
				saved.delete(key);
				saved.set(key, content);
				if (saved.size > 8) saved.delete(saved.keys().next().value);
			},
			blank,
		);
	};
	return Object.assign(start, { saved: (key) => saved.get(key) });
}
export function routes(editable = false) {
	const projects = temporaryProjects((signal, saved, save, blank) =>
		openProject(signal, saved, save, editable, blank),
	);
	return projectRoutes(
		projects,
		async (key) => {
			const saved = projects.saved(key);
			if (saved === undefined) return;
			const { file } = await loadTooling();
			return file.splitFileContents(saved.content).code;
		},
		editable,
	);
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
