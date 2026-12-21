import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { appendMethod } from "./append.mjs";
import { methods } from "./discovery.mjs";
import { replaceSource } from "./edit.mjs";
import { createFixture } from "./fixture.mjs";
import { projectGraph, trackSource } from "./graph.mjs";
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
	const { nodes } = await projectGraph(content, {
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
		async request(name) {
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
		await assert.rejects(replaceSource(session, content), {
			code: "ENSO_EDIT_REVERTED",
		});
		assert.equal(edits.length, 2);
		assert.equal(edits[1].oldVersion, edits[0].newVersion);
		assert.equal(edits[1].newVersion, edits[0].oldVersion);
		assert.equal(session.file.content, original);
		assert.equal(await replaceSource(session, content), content);
		assert.deepEqual(events.eventNames(), []);
	},
);
