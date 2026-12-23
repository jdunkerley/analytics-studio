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
async function evaluate(session, params, needed, watched = new Set(needed)) {
	let invalid = false;
	const done = Promise.withResolvers();
	let complete = false;
	const ready = () => {
		if (complete && invalid) return failed();
		if (complete && !needed.size) done.resolve();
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
			for (const u of updates) {
				if (!watched.has(u.expressionId)) continue;
				if (u.payload?.type === "Panic" || u.payload?.type === "DataflowError")
					invalid = true;
				else if (u.type?.length) needed.delete(u.expressionId);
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
		await done.promise;
	} finally {
		clearTimeout(timeout);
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
) {
	if (writing.has(session)) throw Error("Enso edit already in progress.");
	writing.add(session);
	const path = { rootId: session.rootId, segments: ["src", "Main.enso"] };
	let opened;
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
			const { nodes } = await projectGraph(content, {
				graphId: session.rootId,
				revision: 0,
			});
			const needed = new Set(
				nodes.map((n) => n.id).filter((id) => !session.types.has(id)),
			);
			const params = { edit, execute: true, idMap: idMap(content) };
			try {
				try {
					await evaluate(session, params, needed);
				} catch (error) {
					// An existing collaborative buffer with no lock holder advertises
					// writeCapability on reopen without assigning the lock. Retry only
					// an explicit denial, with the original version precondition.
					if (!opened.writeCapability || error.message !== "Write denied")
						throw error;
					await acquire();
					await evaluate(session, params, needed);
				}
				try {
					await verifyCandidate?.();
				} catch (cause) {
					throw new EvaluationFailed("Cannot preview this result.", { cause });
				}
				await session.request("text/save", {
					path,
					currentVersion: edit.newVersion,
				});
			} catch (error) {
				if (!(error instanceof EvaluationFailed)) throw resync(error);
				try {
					// The candidate has reached its terminal event. Check errors on
					// surviving expressions, then require fresh values even for cached nodes.
					const restored = await projectGraph(opened.content, {
						graphId: session.rootId,
						revision: 0,
					});
					const expected = new Set(restored.nodes.map((n) => n.id));
					await evaluate(
						session,
						{
							edit: {
								path,
								edits: applyDiffAsTextEdits(0, content, opened.content),
								oldVersion: edit.newVersion,
								newVersion: edit.oldVersion,
							},
							execute: true,
							idMap: idMap(opened.content),
						},
						new Set(),
						expected,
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
			if (!reverted) session.file.content = content;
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
