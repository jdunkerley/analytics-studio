import assert from "node:assert/strict";
import test from "node:test";
import { projectGraph, trackSource } from "./graph.mjs";

const real = {
	skip: process.env.ENSO_IDE_ROOT
		? false
		: "Set ENSO_IDE_ROOT to a compiled Enso checkout",
};
const code =
	'from Standard.Table import all\n\nmain =\n    trips = Table.new [["Station", ["East","West"]], ["Trips",[10,20]]]\n    first = trips.take 1\n    count = first.row_count\n    count\n';
const identity = { graphId: "test", revision: 4 };

test(
	"real AST keeps expression IDs, typed receiver wires and unrelated metadata across reopen",
	real,
	async () => {
		const suffix = '{"ide":{"node":{}}}';
		const source = await trackSource(
			`${code}\n\n\n#### METADATA ####\n[]\n${suffix}`,
		);
		assert.ok(source.startsWith(code));
		assert.ok(source.endsWith(suffix));
		const graph = await projectGraph(source, identity);
		assert.deepEqual(
			graph.nodes.map((n) => n.name),
			["trips", "first", "count"],
		);
		const ids = graph.nodes.map((n) => n.id);
		assert.equal(new Set(ids).size, 3);
		const types = new Map(
			ids.map((id, i) => [id, [i === 2 ? "Integer" : "Table"]]),
		);
		const reopened = await projectGraph(await trackSource(source), {
			...identity,
			types,
		});
		assert.deepEqual(
			reopened.nodes.map((n) => n.id),
			ids,
		);
		assert.equal(reopened.nodes[2].outputs[0].type, "Integer");
		for (let i = 1; i <= 2; i++) {
			const port = reopened.nodes[i].inputs[0];
			assert.equal(port.type, "Table");
			assert.equal(port.role, "primary");
			assert.deepEqual(port.binding, {
				kind: "connection",
				source: { nodeId: ids[i - 1], portId: "result" },
			});
		}
	},
);
test("requires configured upstream tooling without attempting a fallback", async () => {
	const root = process.env.ENSO_IDE_ROOT;
	try {
		delete process.env.ENSO_IDE_ROOT;
		await assert.rejects(projectGraph(code, identity), /ENSO_IDE_ROOT/);
	} finally {
		if (root !== undefined) process.env.ENSO_IDE_ROOT = root;
	}
});
test(
	"reading untracked assignments cannot silently generate new expression identities",
	real,
	async () => {
		await assert.rejects(projectGraph(code, identity), /identity/);
	},
);
test("a direct alias preserves its input connection", real, async () => {
	const source = await trackSource(
		"main =\n    value = 4\n    result = value\n    result\n",
	);
	const { nodes } = await projectGraph(source, identity);
	assert.equal(nodes[1].inputs[0]?.binding.source.nodeId, nodes[0].id);
});
