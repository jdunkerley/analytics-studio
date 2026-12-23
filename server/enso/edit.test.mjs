import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { appendMethod } from "./append.mjs";
import { methods } from "./discovery.mjs";
import { replaceSource } from "./edit.mjs";
import { createFixture } from "./fixture.mjs";
import { editSource, projectGraph, trackSource } from "./graph.mjs";
import { openResults } from "./results.mjs";
import { openSession } from "./session.mjs";

const engine = process.env.ENSO_BIN;
test("apply live AST edits and read actual take and row_count values in the same execution context", {
	skip:
		(!engine || !process.env.ENSO_IDE_ROOT) && "Set ENSO_BIN and ENSO_IDE_ROOT",
	timeout: 150000,
}, async (t) => {
	const fixture = await createFixture(engine);
	let session, view;
	t.after(async () => {
		view?.close();
		await session?.close();
		await fixture.close();
	});
	session = await openSession({ engine, project: fixture.project });

	const contextId = session.contextId;
	view = await openResults(session);

	const project = () =>
		projectGraph(session.file.content, {
			graphId: session.rootId,
			revision: 0,
			types: session.types,
		});
	const start = await project();
	// Force a real runtime failure through the internal AST writer only.
	const invalid = await appendMethod(session.file.content, {
		producerId: start.nodes[0].id,
		descriptor: { name: "studio_nonexistent_method", arguments: [] },
		name: "invalid",
	});
	const prior = await view.read(start);
	const original = session.file.content;
	const invalidResult = await editSource(original, {
		kind: "setSource",
		source: original
			.split("#### METADATA")[0]
			.replace("count + 0", "count.studio_nonexistent_method"),
	});
	await assert.rejects(
		replaceSource(
			session,
			invalidResult,
			async () => {
				assert.deepEqual(await view.read(await project()), prior);
			},
			async () => {},
		),
		{ code: "ENSO_EDIT_REVERTED" },
	);
	assert.equal(session.file.content, original);
	let verified = false;
	await assert.rejects(
		replaceSource(session, invalid, async () => {
			assert.deepEqual(await view.read(await project()), prior);
			verified = true;
		}),
		{
			code: "ENSO_EDIT_REVERTED",
		},
	);
	assert.equal(verified, true);
	assert.deepEqual(await project(), start);
	for (const [name, method, values] of [
		["first", "take", [2]],
		["n", "row_count", []],
	]) {
		const receiver =
			name === "first" ? start.nodes[0] : (await project()).nodes.at(-1);
		const descriptor = methods(session.snapshot, {
			receivers: [receiver.outputs[0].type],
			modules: ["Standard.Table.Table", "Standard.Table"],
		}).find((d) => d.name === method);
		assert.ok(descriptor, method);
		const source = await appendMethod(session.file.content, {
			producerId: receiver.id,
			descriptor,
			name,
			values,
		});
		if (name === "n") {
			const confirmed = await project();
			const results = await view.read(confirmed);
			let restored = false;
			await assert.rejects(
				replaceSource(
					session,
					source,
					async () => {
						assert.deepEqual(await view.read(confirmed), results);
						restored = true;
					},
					async () => {
						throw Error("Preview unavailable");
					},
				),
				{ code: "ENSO_EDIT_REVERTED" },
			);
			assert.equal(restored, true);
			assert.deepEqual(await project(), confirmed);
		}
		await replaceSource(session, source);
		assert.equal(session.contextId, contextId);
		const graph = await project();
		assert.equal(graph.nodes.at(-1).name, name);
		const results = await view.read(graph);
		const preview = results.at(-1).preview;
		assert.equal(
			preview.kind === "table" ? preview.rowCount : Number(preview.value),
			2,
		);
		assert.equal(graph.nodes[0].id, start.nodes[0].id);
	}
});
const upstream = {
	skip:
		!process.env.ENSO_IDE_ROOT && "Set ENSO_IDE_ROOT for upstream AST tools",
};
async function simulated() {
	const events = new EventEmitter();
	const original = await trackSource("main =\n    x = 1\n    x + 0\n");
	const content = await trackSource("main =\n    y = 2\n    y + 0\n");
	const restoredId = (
		await projectGraph(original, { graphId: "test", revision: 0 })
	).resultId;
	const { nodes, resultId } = await projectGraph(content, {
		graphId: "test",
		revision: 1,
	});
	const calls = [];
	const session = {
		types: new Map(),
		rootId: "root",
		contextId: "ctx",
		file: { content: original },
		on(name, f) {
			events.on(name, f);
			return () => events.off(name, f);
		},
		async request(name, params) {
			calls.push(name);
			if (name === "text/openFile")
				return {
					writeCapability: {},
					content: original,
					currentVersion: "old",
				};
			if (name === "text/applyEdit") {
				events.emit("executionContext/executionComplete", { contextId: "ctx" });
				events.emit("executionContext/expressionUpdates", {
					contextId: "ctx",
					updates: [
						{
							expressionId:
								params?.edit.newVersion === "old" ? restoredId : resultId,
							type: ["Integer"],
							payload: { type: "Value" },
						},
						{
							expressionId: nodes[0].id,
							type: ["Integer"],
							payload: { type: "Value" },
						},
					],
				});
			}
		},
	};
	return { session, content, calls, events, original };
}
test(
	"reject competing source edits before applying or saving",
	upstream,
	async () => {
		const { session, content, calls } = await simulated();
		session.file.content = "newer";
		await assert.rejects(replaceSource(session, content), {
			code: "ENSO_RESYNC_REQUIRED",
		});
		assert.deepEqual(calls, ["text/openFile", "text/closeFile"]);
	},
);
test(
	"evaluate across out-of-order type and completion notifications",
	upstream,
	async () => {
		const { session, content, events } = await simulated();
		assert.equal(await replaceSource(session, content), content);
		assert.deepEqual(events.eventNames(), []);
	},
);

test(
	"reverse a failed execution using the candidate version guard",
	upstream,
	async () => {
		const { session, content, events, original } = await simulated();
		const rpc = session.request;
		const edits = [];
		session.request = async (name, params) => {
			if (name === "text/applyEdit") {
				edits.push(params.edit);
				if (edits.length === 1) {
					events.emit("executionContext/executionFailed", { contextId: "ctx" });
					return;
				}
			}
			return rpc(name, params);
		};
		await assert.rejects(
			replaceSource(session, content, async () => {}),
			{
				code: "ENSO_EDIT_REVERTED",
			},
		);
		assert.equal(edits.length, 2);
		assert.equal(edits[1].oldVersion, edits[0].newVersion);
		assert.equal(edits[1].newVersion, edits[0].oldVersion);
		assert.equal(session.file.content, original);
		assert.equal(await replaceSource(session, content), content);
		assert.deepEqual(events.eventNames(), []);
	},
);
test(
	"reject an unprojectable candidate before saving and verify the original",
	upstream,
	async () => {
		const { session, content, calls, original } = await simulated();
		let verified = false;
		await assert.rejects(
			replaceSource(
				session,
				content,
				async () => {
					verified = true;
				},
				async () => {
					assert.ok(!calls.includes("text/save"));
					throw Error("Unsupported preview");
				},
			),
			{ code: "ENSO_EDIT_REVERTED" },
		);
		assert.equal(verified, true);
		assert.equal(session.file.content, original);
		assert.equal(calls.filter((n) => n === "text/applyEdit").length, 2);
	},
);
test(
	"a typed Pending result is not a successful final value",
	upstream,
	async () => {
		const { session, content, events } = await simulated();
		const { resultId, nodes } = await projectGraph(content, {
			graphId: "test",
			revision: 1,
		});
		const rpc = session.request;
		let first = true;
		session.request = async (name, params) => {
			if (name !== "text/applyEdit" || !first) return rpc(name, params);
			first = false;
			const update = (expressionId, type) =>
				events.emit("executionContext/expressionUpdates", {
					contextId: "ctx",
					updates: [{ expressionId, type: ["Integer"], payload: { type } }],
				});
			events.emit("executionContext/executionComplete", { contextId: "ctx" });
			update(nodes[0].id, "Value");
			update(resultId, "Pending");
			setImmediate(() => update(resultId, "DataflowError"));
		};
		await assert.rejects(
			replaceSource(session, content, async () => {}),
			{ code: "ENSO_EDIT_REVERTED" },
		);
	},
);
test(
	"checkpoint a saved edit even when closing its file fails",
	upstream,
	async () => {
		for (const failing of ["text/closeFile", "text/save"]) {
			const { session, content, calls } = await simulated();
			const rpc = session.request;
			session.request = async (name, params) => {
				const result = await rpc(name, params);
				if (name === failing) throw Error("request failed");
				return result;
			};
			const saved = [];
			await assert.rejects(
				replaceSource(session, content, undefined, undefined, (source) => {
					assert.equal(calls.at(-1), "text/save");
					saved.push(source);
				}),
				{ code: "ENSO_RESYNC_REQUIRED" },
			);
			assert.deepEqual(saved, failing === "text/closeFile" ? [content] : []);
		}
	},
);
test(
	"checkpoint a verified edit when the session closes before the save reply",
	upstream,
	async () => {
		const { session, content } = await simulated();
		const rpc = session.request;
		session.request = async (name, params) => {
			if (name === "text/save") session.closed = true;
			if (session.closed) throw Error("Enso session closed.");
			return rpc(name, params);
		};
		const saved = [];
		await assert.rejects(
			replaceSource(session, content, undefined, undefined, (source) =>
				saved.push(source),
			),
			{ code: "ENSO_RESYNC_REQUIRED" },
		);
		assert.deepEqual(saved, [content]);
	},
);
test(
	"never checkpoint an edit when the session closes before it is verified",
	upstream,
	async () => {
		for (const stage of ["text/applyEdit", "candidate"]) {
			const { session, content } = await simulated();
			const rpc = session.request;
			session.request = async (name, params) => {
				if (name === stage) session.closed = true;
				if (session.closed) throw Error("Enso session closed.");
				return rpc(name, params);
			};
			const saved = [];
			await assert.rejects(
				replaceSource(
					session,
					content,
					undefined,
					async () => {
						session.closed = true;
						throw Error("Enso session closed.");
					},
					(source) => saved.push(source),
				),
				{ code: "ENSO_RESYNC_REQUIRED" },
			);
			assert.deepEqual(saved, []);
		}
	},
);
test("an unchanged buffer still reports close failure", upstream, async () => {
	const { session, original } = await simulated();
	const rpc = session.request;
	session.request = async (name) => {
		if (name === "text/closeFile") throw Error("close failed");
		return rpc(name);
	};
	await assert.rejects(replaceSource(session, original), {
		code: "ENSO_RESYNC_REQUIRED",
	});
});
for (const broken of [true, false, "late"])
	test(
		"rollback drains candidate completion and checks restored values: " +
			broken,
		upstream,
		async () => {
			const { session, original, content, events } = await simulated();
			const id = async (source) =>
				(await projectGraph(source, { graphId: "test", revision: 0 })).nodes[0]
					.id;
			const before = await id(original),
				after = await id(content);
			const { resultId } = await projectGraph(original, {
				graphId: "test",
				revision: 0,
			});
			const rpc = session.request;
			const emit = (name, data = {}) =>
				events.emit(`executionContext/${name}`, { contextId: "ctx", ...data });
			const value = (expressionId, type) =>
				emit("expressionUpdates", {
					updates: [{ expressionId, type: ["Integer"], payload: { type } }],
				});
			let edits = 0,
				finished = false,
				early = false;
			session.request = async (name, params) => {
				if (name === "text/applyEdit") {
					if (++edits === 1) {
						value(after, "Panic");
						setImmediate(() => {
							finished = true;
							emit("executionComplete");
						});
					} else {
						early = !finished;
						value(before, broken === true ? "DataflowError" : "Value");
						value(resultId, "Value");
						emit("executionComplete");
					}
					return;
				}

				return rpc(name, params);
			};
			let verified = false;
			await assert.rejects(
				replaceSource(session, content, async () => {
					verified = true;
					if (broken === "late") {
						value(before, "Value");
						await new Promise((resolve) => setImmediate(resolve));
						value(before, "DataflowError");
						throw Error("Restored visualization failed");
					}
				}),
				{
					code: broken ? "ENSO_RESYNC_REQUIRED" : "ENSO_EDIT_REVERTED",
				},
			);
			assert.equal(early, false);
			assert.equal(verified, broken !== true);
			assert.equal(edits, 2);
		},
	);

for (const change of [
	"expression",
	"imports",
	"removed receiver",
	"late candidate",
	"late secondary type",
])
	test(
		`candidate and rollback wait for the changed card type after final Value: ${change}`,
		upstream,
		async () => {
			const { session, events } = await simulated();
			const source = 'main =\n    x = Table.new [["x",[1]]]\n    42\n';
			const original = await trackSource(
				change === "removed receiver"
					? source
							.replace("    x =", "    base = 1\n    x =")
							.replace("Table.new", "base.new")
					: "from Standard.Table import all\n" + source,
			);
			const options = { graphId: "test", revision: 1 };
			const { nodes, resultId } = await projectGraph(original, options);
			const id = nodes.at(-1).id;
			const table = "Standard.Table.Table.Table";
			session.file.content = original;
			session.types.set(id, [table]);
			const content = await editSource(
				original,
				change === "imports" || change === "removed receiver"
					? {
							kind: "setSource",
							source:
								change === "imports"
									? source
									: source.replace("Table.new", "base.new"),
						}
					: {
							kind: "setExpression",
							nodeId: id,
							expression: "1",
						},
			);
			const candidateId = (await projectGraph(content, options)).resultId;
			let staged;
			function value(expressionId, ...type) {
				session.types.set(expressionId, type);
				events.emit("executionContext/expressionUpdates", {
					contextId: "ctx",
					updates: [{ expressionId, type, payload: { type: "Value" } }],
				});
			}
			session.request = async (name, params) => {
				if (name === "text/openFile")
					return {
						content: original,
						currentVersion: "old",
						writeCapability: {},
					};
				if (change === "imports" && name === "text/applyEdit") {
					assert.equal(params.execute, false);
					staged = params;
					return;
				}
				if (change === "imports" && name === "executionContext/recompute") {
					assert.deepEqual(params, {
						contextId: "ctx",
						invalidatedExpressions: "all",
					});
					params = staged;
					staged = undefined;
				} else if (name !== "text/applyEdit") return;
				events.emit("executionContext/executionComplete", { contextId: "ctx" });
				const restoring = params.edit.newVersion === "old";
				if (change === "late candidate" && !restoring) {
					events.emit("executionContext/expressionUpdates", {
						contextId: "ctx",
						updates: [
							{ expressionId: candidateId, payload: { type: "Panic" } },
						],
					});
					return;
				}
				if (change === "late candidate") value(id, "Integer");
				if (change === "late secondary type" && restoring)
					value(id, table, "Other");
				value(restoring ? resultId : candidateId, "Integer");
				setImmediate(() =>
					value(id, params.edit.newVersion === "old" ? table : "Integer"),
				);
			};
			const projected = [];
			const preview = () => projected.push(...session.types.get(id));
			await assert.rejects(
				replaceSource(session, content, preview, async () => {
					preview();
					throw Error("Projection rejected");
				}),
				{ code: "ENSO_EDIT_REVERTED" },
			);
			assert.deepEqual(
				projected,
				change === "late candidate" ? [table] : ["Integer", table],
			);
		},
	);
test(
	"a late retained result error rejects an inline edit with valid cards",
	upstream,
	async () => {
		const { session, original, events } = await simulated();
		const options = { graphId: "test", revision: 1 };
		const { nodes, resultId } = await projectGraph(original, options);
		const nodeId = nodes[0].id;
		session.types.set(nodeId, ["Integer"]);
		const candidate = await editSource(original, {
			kind: "setExpression",
			nodeId,
			expression: "5",
		});
		assert.equal((await projectGraph(candidate, options)).resultId, resultId);
		const rpc = session.request;
		const saved = [];
		let edits = 0,
			restored = false;
		let delivered = false;
		session.request = async (name, params) => {
			if (name === "text/save") saved.push(params.currentVersion);
			if (name !== "text/applyEdit") return rpc(name, params);
			edits++;
			events.emit("executionContext/executionComplete", { contextId: "ctx" });
			if (edits === 2)
				setImmediate(() => {
					delivered = true;
					events.emit("executionContext/expressionUpdates", {
						contextId: "ctx",
						updates: [
							{
								expressionId: nodeId,
								type: ["Integer"],
								payload: { type: "Value" },
							},
							{
								expressionId: resultId,
								type: ["Integer"],
								payload: { type: "Value" },
							},
						],
					});
				});
			if (edits === 1)
				setImmediate(() =>
					events.emit("executionContext/expressionUpdates", {
						contextId: "ctx",
						updates: [
							{ expressionId: resultId, payload: { type: "DataflowError" } },
						],
					}),
				);
		};
		await assert.rejects(
			replaceSource(
				session,
				candidate,
				async () => {
					restored = true;
				},
				async () => {},
			),
			{ code: "ENSO_EDIT_REVERTED" },
		);
		assert.equal(restored, true);
		assert.equal(delivered, true);
		assert.equal(edits, 2);
		assert.equal(session.file.content, original);
		assert.deepEqual(saved, ["old"]);
	},
);
test(
	"an existing card panic reverses a retained-ID expression edit and verifies restored values",
	upstream,
	async () => {
		const { session, original, events } = await simulated();
		const saved = [];
		const { nodes, resultId } = await projectGraph(original, {
			graphId: "test",
			revision: 1,
		});
		const nodeId = nodes[0].id;
		session.types.set(nodeId, ["Integer"]);
		const candidate = await editSource(original, {
			kind: "setExpression",
			nodeId,
			expression: "missing",
		});
		const rpc = session.request;
		let count = 0;
		let verified = false;
		session.request = async (name, params) => {
			if (name === "text/save") saved.push(params.currentVersion);
			if (name === "text/applyEdit") {
				count++;
				events.emit("executionContext/expressionUpdates", {
					contextId: "ctx",
					updates: [
						{
							expressionId: nodeId,
							type: ["Integer"],
							payload: { type: count === 1 ? "Panic" : "Value" },
						},
						{
							expressionId: resultId,
							type: ["Integer"],
							payload: { type: "Value" },
						},
					],
				});
				events.emit("executionContext/executionComplete", { contextId: "ctx" });
				return;
			}
			return rpc(name, params);
		};
		await assert.rejects(
			replaceSource(session, candidate, async () => {
				verified = true;
			}),
			{ code: "ENSO_EDIT_REVERTED" },
		);
		assert.equal(count, 2);
		assert.equal(verified, true);
		assert.equal(session.file.content, original);
		assert.deepEqual(saved, ["old"]);
	},
);
for (const recovers of [true, false])
	test(
		"a restored value clears a late candidate error: " + recovers,
		upstream,
		async (t) => {
			if (!recovers) t.mock.timers.enable({ apis: ["setTimeout"] });
			const { session, original, events } = await simulated();
			const { nodes, resultId } = await projectGraph(original, {
				graphId: "test",
				revision: 1,
			});
			const nodeId = nodes[0].id;
			session.types.set(nodeId, ["Integer"]);
			const candidate = await editSource(original, {
				kind: "setExpression",
				nodeId,
				expression: "missing",
			});
			const rpc = session.request;
			let count = 0,
				verified = false;
			const emit = (name, data = {}) =>
				events.emit(`executionContext/${name}`, { contextId: "ctx", ...data });
			const update = (type, ...ids) =>
				emit("expressionUpdates", {
					updates: ids.map((expressionId) => ({
						expressionId,
						type: ["Integer"],
						payload: { type },
					})),
				});
			session.request = async (name, params) => {
				if (name !== "text/applyEdit") return rpc(name, params);
				if (++count === 1) return emit("executionFailed");
				// Enso batches card updates but sends completion immediately.
				update("Panic", nodeId);
				emit("executionComplete");
				setImmediate(() => {
					update("Value", ...(recovers ? [nodeId] : []), resultId);
					if (recovers) return;
					// Steady traffic, even for watched expressions, must not extend the wait to
					// the overall 30-second limit.
					for (let i = 0; i < 8; i++) {
						t.mock.timers.tick(4000);
						update("Value", "unrelated");
						update("Value", resultId);
					}
				});
			};
			await assert.rejects(
				replaceSource(session, candidate, async () => {
					verified = true;
				}),
				(error) => {
					assert.equal(
						error.code,
						recovers ? "ENSO_EDIT_REVERTED" : "ENSO_RESYNC_REQUIRED",
					);
					if (!recovers)
						assert.equal(error.cause.message, "Enso evaluation failed.");
					return true;
				},
			);
			assert.equal(verified, recovers);
			assert.equal(count, 2);
		},
	);
