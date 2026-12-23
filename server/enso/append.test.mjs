import assert from "node:assert/strict";
import test from "node:test";
import { appendMethod } from "./append.mjs";
import { loadTooling, projectGraph, trackSource } from "./graph.mjs";

const real = {
	skip: process.env.ENSO_IDE_ROOT
		? false
		: "Set ENSO_IDE_ROOT to a compiled Enso checkout",
};
const code =
	'from Standard.Base import all\nfrom Standard.Table import all\n\nmain =\n    trips = Table.new [["Trips", [10,20,30]], ["Station", ["West","East","North"]]] # rows\n    count = trips.row_count # keep\n    # output\n    count + 0\n\nhelper arg = arg\n';
const descriptor = {
	name: "take",
	arguments: [{ label: "range", optional: true }],
};
const graph = (content) =>
	projectGraph(content, { graphId: "test", revision: 0 });
test(
	"append with upstream AST preserves IDs, metadata, comments and final expression",
	real,
	async () => {
		const { file } = await loadTooling();
		const metadataJson = '{"ide":{"node":{},"extra":"untouched"}}';
		const source = await trackSource(
			file.combineFileParts({ code, metadataJson, idMapJson: "[]" }),
		);
		const before = await graph(source);
		const updated = await appendMethod(source, {
			producerId: before.nodes[0].id,
			descriptor,
			name: "first",
			values: ["2"],
		});
		const first = await graph(updated);
		assert.deepEqual(first.nodes.slice(0, 2), before.nodes);
		assert.equal(first.nodes[2]?.expression, "trips.take 2");
		const final = await appendMethod(updated, {
			producerId: first.nodes[2].id,
			descriptor: { name: "row_count", arguments: [] },
			name: "n",
		});
		const after = await graph(final);
		assert.deepEqual(after.nodes.slice(0, 3), first.nodes);
		assert.equal(
			after.nodes[3].inputs[0].binding.source.nodeId,
			first.nodes[2].id,
		);
		assert.equal(file.splitFileContents(final).metadataJson, metadataJson);
		assert.equal(
			file.splitFileContents(final).code,
			code.replace(
				"    # output",
				"    first = trips.take 2\n    n = first.row_count\n    # output",
			),
		);
	},
);
test(
	"trailing omission leaves Enso in charge of the default",
	real,
	async () => {
		const source = await trackSource(code);
		const producerId = (await graph(source)).nodes[0].id;
		const updated = await appendMethod(source, {
			producerId,
			descriptor,
			name: "first",
			values: [""],
		});
		assert.equal((await graph(updated)).nodes.at(-1).expression, "trips.take");
	},
);
test(
	"invalid identifiers, parameters and stale receivers never produce Enso code",
	real,
	async () => {
		const source = await trackSource(code);
		const producerId = (await graph(source)).nodes[0].id;
		const base = { producerId, descriptor, name: "first", values: ["2"] };
		for (const change of [
			{ name: "count" },
			{ name: "bad\n    evil" },
			{ name: "=" },
			{ name: "_" },
			{ name: "type" },
			{ name: "Upper" },
			{ descriptor: { ...descriptor, name: "take 3" } },
			{ producerId: "stale" },
			{ values: [null] },
			{ values: [["1"]] },
			{ values: [1.1] },
			{ values: [Number.MAX_SAFE_INTEGER + 1] },
			{ values: ["2 #"] },
			{ values: [1, 2] },
			{
				values: [],
				descriptor: { ...descriptor, arguments: [{ optional: false }] },
			},
		]) {
			await assert.rejects(appendMethod(source, { ...base, ...change }));
		}
	},
);
test(
	"negative integer stays a method argument after reparsing",
	real,
	async () => {
		const source = await trackSource(code);
		const producerId = (await graph(source)).nodes[0].id;
		const updated = await appendMethod(source, {
			producerId,
			descriptor,
			name: "last",
			values: [-2],
		});
		const node = (await graph(updated)).nodes.at(-1);
		assert.equal(node.expression, "trips.take (-2)");
		assert.equal(node.inputs[0].binding.source.nodeId, producerId);
	},
);

test(
	"reject append shadowing an earlier function before execution",
	real,
	async () => {
		const source = await trackSource(
			code
				.split("helper arg")[0]
				.replace("trips.row_count", "helper trips.row_count"),
		);
		const before = await graph(source);
		const { prepareEdit } = await import("./project.mjs");
		const result = await prepareEdit(
			source,
			{
				kind: "create",
				producer: { nodeId: before.nodes[0].id },
				name: "helper",
				values: ["2"],
			},
			{ descriptor },
			false,
		);
		assert.equal(result.status, "rejected");
		assert.match(result.message, /ambiguous binding/);
	},
);
