import { isDeepStrictEqual } from "node:util";
import { loadTooling, projectGraph, withTooling } from "./graph.mjs";

const writing = new WeakSet();
class EvaluationFailed extends Error {}

function resync(cause) {
	return Object.assign(
		new Error("Enso source may have changed. Reopen the project.", { cause }),
		{ code: "ENSO_RESYNC_REQUIRED" },
	);
}

// Execution completion and the final expression type notifications may arrive
// in either order. Ignore updates belonging to another runtime context.
async function evaluate(
	session,
	params,
	needed,
	watched = new Set(needed),
	restoredTypes,
) {
	const errors = new Set();
	const done = Promise.withResolvers();
	let complete = false,
		grace;
	const ready = () => {
		if (!complete) return;
		if (errors.size) {
			if (!restoredTypes) return failed();
			// Enso batches card updates every second but sends completion at once.
			// A candidate error can therefore arrive during the restore. Give the
			// restored value time to replace it, however many updates arrive.
			grace ??= setTimeout(failed, 5000);
			return;
		}
		clearTimeout(grace);
		grace = undefined;
		if (!needed.size) done.resolve();
	};
	const listen = (method, f) =>
		session.on(`executionContext/${method}`, (event) => {
			if (event.contextId === session.contextId) f(event);
		});
	const failed = () =>
		done.reject(new EvaluationFailed("Enso evaluation failed."));
	const dispose = [
		session.on("closed", () => done.reject(Error("Enso session closed."))),
		listen("executionFailed", failed),
		listen("executionComplete", () => {
			complete = true;
			ready();
		}),
		listen("expressionUpdates", ({ updates }) => {
			const relevant = updates.filter((u) => watched.has(u.expressionId));
			if (!relevant.length) return;
			for (const u of relevant) {
				if (u.payload?.type === "Panic" || u.payload?.type === "DataflowError")
					errors.add(u.expressionId);
				// A late candidate notification can share the restored card ID.
				else if (
					u.type?.length &&
					u.payload?.type === "Value" &&
					(!restoredTypes?.has(u.expressionId) ||
						isDeepStrictEqual(restoredTypes.get(u.expressionId), u.type))
				) {
					needed.delete(u.expressionId);
					if (restoredTypes) errors.delete(u.expressionId);
				}
			}
			ready();
		}),
	];
	const timeout = setTimeout(
		() => done.reject(Error("Enso evaluation timed out.")),
		30000,
	);
	try {
		// A failed evaluation may be reported before the edit acknowledgement.
		// Wait for acknowledgement before attempting any reversal.
		done.promise.catch(() => {});
		await session.request("text/applyEdit", params);
		if (!params.execute)
			await session.request("executionContext/recompute", {
				contextId: session.contextId,
				invalidatedExpressions: "all",
			});
		await done.promise;
	} finally {
		clearTimeout(timeout);
		clearTimeout(grace);
		for (const stop of dispose) stop();
	}
}

// Only the server's AST writer supplies content. Keep one writer per project
// and validate the live text buffer again before using its current version.
export async function replaceSource(
	session,
	content,
	verifyRestored,
	verifyCandidate,
	onSaved,
) {
	if (writing.has(session)) throw Error("Enso edit already in progress.");
	writing.add(session);
	const path = { rootId: session.rootId, segments: ["src", "Main.enso"] };
	let opened;
	let saving = false;
	let reverted, closeError;
	try {
		opened = await session.request("text/openFile", { path });
		if (opened.content !== session.file.content) throw resync();
		if (opened.content !== content) {
			const acquire = () =>
				session.request("capability/acquire", {
					method: "text/canEdit",
					registerOptions: { path },
				});
			if (!opened.writeCapability) await acquire();
			const { file, ids } = await loadTooling();
			const { applyDiffAsTextEdits, computeTextChecksum } = await withTooling(
				async (app) => ({
					...(await import(`${app}ydoc-server/dist/edits.js`)),
					...(await import(`${app}ydoc-shared/dist/languageServer.js`)),
				}),
			);
			const idMap = (source) =>
				ids.idMapToArray(
					ids.deserializeIdMap(file.splitFileContents(source).idMapJson),
				);
			const edit = {
				path,
				edits: applyDiffAsTextEdits(0, opened.content, content),
				oldVersion: opened.currentVersion,
				newVersion: computeTextChecksum(content),
			};
			const { nodes, resultId, importSource, imports } = await projectGraph(
				content,
				{
					graphId: session.rootId,
					revision: 0,
				},
			);
			const watched = new Set(nodes.map((n) => n.id));
			const original = await projectGraph(opened.content, {
				graphId: session.rootId,
				revision: 0,
			});
			// Cards are in dependency order. A retained ID does not mean its
			// cached type is valid after an expression or upstream change.
			const before = new Map(original.nodes.map((n) => [n.id, n]));
			const restoredTypes = new Map();
			for (const id of before.keys()) {
				const types = session.types.get(id);
				if (types?.length) restoredTypes.set(id, [...types]);
			}
			const changed = new Set();
			for (const node of nodes) {
				const prior = before.get(node.id);
				if (
					importSource !== original.importSource ||
					prior?.expression !== node.expression ||
					prior.inputs.length !== node.inputs.length ||
					node.inputs.some((input, i) => {
						const id = input.binding.source.nodeId;
						return (
							changed.has(id) || prior.inputs[i]?.binding.source.nodeId !== id
						);
					})
				)
					changed.add(node.id);
			}
			const needed = new Set(
				[...watched].filter((id) => changed.has(id) || !session.types.has(id)),
			);
			// The project assigns a fresh non-card result ID on every apply.
			if (resultId) {
				watched.add(resultId);
				needed.add(resultId);
			}
			// Import edits require fresh types for every binding, even cached ones.
			const execute = importSource === original.importSource;
			const params = { edit, execute, idMap: idMap(content) };
			try {
				try {
					await evaluate(session, params, needed, watched);
				} catch (error) {
					// An existing collaborative buffer with no lock holder advertises
					// writeCapability on reopen without assigning the lock. Retry only
					// an explicit denial, with the original version precondition.
					if (!opened.writeCapability || error.message !== "Write denied")
						throw error;
					await acquire();
					await evaluate(session, params, needed, watched);
				}
				try {
					await verifyCandidate?.();
				} catch (cause) {
					throw Object.assign(
						new EvaluationFailed("Cannot preview this result.", { cause }),
						{ previewFailed: true },
					);
				}
				saving = true;
				await session.request("text/save", {
					path,
					currentVersion: edit.newVersion,
				});
			} catch (error) {
				// Enso may have saved this verified edit before the session closed.
				if (saving && session.closed) onSaved?.(content);
				if (!(error instanceof EvaluationFailed)) throw resync(error);
				try {
					// The candidate has reached its terminal event. Check errors on
					// surviving expressions, then require fresh values even for cached nodes.
					const expected = new Set(original.nodes.map((n) => n.id));
					if (original.resultId) expected.add(original.resultId);
					await evaluate(
						session,
						{
							edit: {
								path,
								edits: applyDiffAsTextEdits(0, content, opened.content),
								oldVersion: edit.newVersion,
								newVersion: edit.oldVersion,
							},
							execute,
							idMap: idMap(opened.content),
						},
						new Set(
							[...expected].filter(
								(id) => id === original.resultId || changed.has(id),
							),
						),
						expected,
						restoredTypes,
					);
					// Context notifications carry no execution ID. Only a new set of
					// visualization slots can prove these values belong to the restore.
					if (!verifyRestored) throw Error("No restoration check available.");
					await verifyRestored();
					await session.request("text/save", {
						path,
						currentVersion: edit.oldVersion,
					});
				} catch (cause) {
					throw resync(cause);
				}
				reverted = Object.assign(error, { code: "ENSO_EDIT_REVERTED" });
			}
			if (!reverted) {
				session.file.content = content;
				session.file.imports = imports;
				// Closing the file can still fail. Checkpoint the saved Code first.
				onSaved?.(content);
			}
		}
	} finally {
		try {
			if (opened) await session.request("text/closeFile", { path });
		} catch (cause) {
			closeError = resync(cause);
		} finally {
			writing.delete(session);
		}
	}
	if (closeError) throw closeError;
	if (reverted) throw reverted;
	return content;
}
