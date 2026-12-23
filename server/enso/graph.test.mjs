import assert from "node:assert/strict";
import test from "node:test";
import { editSource, projectGraph, trackSource } from "./graph.mjs";

const real = {
	skip: process.env.ENSO_IDE_ROOT
		? false
		: "Set ENSO_IDE_ROOT to a compiled Enso checkout",
};
const code =
	'from Standard.Table import all\n\nmain =\n    trips = Table.new [["Station", ["East","West"]], ["Trips",[10,20]]]\n    first = trips.take 1\n    count = first.row_count\n    count\n';
const identity = { graphId: "test", revision: 4 };
test(
	"every execution gets an independent result identity without changing card IDs or text",
	real,
	async () => {
		const { executionSource } = await import("./graph.mjs");
		const original = await trackSource(code);
		const before = await projectGraph(original, identity);
		const results = new Set([before.resultId]);
		for (let i = 0; i < 3; i++) {
			const next = await executionSource(original);
			assert.equal(
				next.split("#### METADATA")[0],
				original.split("#### METADATA")[0],
			);
			const graph = await projectGraph(next, identity);
			assert.deepEqual(graph.nodes, before.nodes);
			results.add(graph.resultId);
		}
		assert.equal(results.size, 4);
	},
);
test("source scope follows unaliased Table imports", real, async () => {
	const original = await trackSource(code);
	assert.ok(
		(await projectGraph(original, identity)).imports?.includes(
			"Standard.Table.Table",
		),
	);
	const aliased = await editSource(original, {
		kind: "setSource",
		source: code
			.replace(
				"from Standard.Table import all",
				"import Standard.Table.Table as T",
			)
			.replace("Table.new", "T.new"),
	});
	assert.ok(
		!(await projectGraph(aliased, identity)).imports.includes(
			"Standard.Table.Table",
		),
	);
});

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

test(
	"member calls map to exact UTF16 expression and binding ranges",
	real,
	async () => {
		const source = await trackSource(code.replace("East", "🚲"));
		const { nodes } = await projectGraph(source, identity);
		for (const [i, call] of [
			[1, "take 1"],
			[2, "row_count"],
		]) {
			const node = nodes[i];
			assert.deepEqual(node.member, { argument: "self", call });
			assert.equal(
				source.slice(node.range.from, node.range.to),
				node.expression,
			);
			assert.equal(
				source.slice(node.bindingOffset, node.bindingOffset + node.name.length),
				node.name,
			);
		}
	},
);

test(
	"rename only bound identifiers, retaining comments, strings, method names and IDs",
	real,
	async () => {
		const initial = code
			.replace("East", "trips")
			.replace("trips.take 1", "trips.trips 1 # trips");
		const before = await trackSource(initial);
		const { nodes } = await projectGraph(before, identity);
		const command = { kind: "rename", nodeId: nodes[0].id, name: "rides" };
		const after = await editSource(before, command);
		assert.ok(
			after.startsWith(
				initial
					.replace("trips =", "rides =")
					.replace("trips.trips", "rides.trips"),
			),
		);
		assert.deepEqual(
			(await projectGraph(after, identity)).nodes.map((n) => n.id),
			nodes.map((n) => n.id),
		);
		await assert.rejects(
			editSource(before, { ...command, name: "first" }),
			/exists/,
		);
	},
);

test(
	"expression changes preserve all card IDs and rewire the receiver",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		const after = await editSource(before, {
			kind: "setExpression",
			nodeId: nodes[2].id,
			expression: "trips.row_count",
		});
		assert.ok(
			after.startsWith(code.replace("first.row_count", "trips.row_count")),
		);
		const graph = await projectGraph(after, identity);
		assert.deepEqual(
			graph.nodes.map((n) => n.id),
			nodes.map((n) => n.id),
		);
		assert.equal(graph.nodes[2].inputs[0].binding.source.nodeId, nodes[0].id);
	},
);

test(
	"Code edits keep IDs for unchanged bindings and preserve metadata",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		const source = code.replace("take 1", "take 3");
		const after = await editSource(before, { kind: "setSource", source });
		assert.ok(after.startsWith(source));
		assert.ok(after.endsWith('{"ide":{"node":{}}}'));
		assert.deepEqual(
			(await projectGraph(after, identity)).nodes.map((n) => n.id),
			nodes.map((n) => n.id),
		);
	},
);

test(
	"create inserts Table.new before the result and keeps existing IDs",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		const values = ['[["Age", [21, 22]]]'];
		const after = await editSource(before, {
			kind: "create",
			name: "ages",
			values,
		});
		assert.ok(
			after.startsWith(
				code.replace(
					"    count\n",
					`    ages = Table.new ${values[0]}\n    count\n`,
				),
			),
		);
		const graph = await projectGraph(after, identity);
		assert.deepEqual(graph.nodes.slice(0, 3), nodes);
		assert.deepEqual(graph.nodes[3].inputs, []);
	},
);

test("Code rename retains a unique expression ID", real, async () => {
	const before = await trackSource(code);
	const source = code.replaceAll("trips", "rides");
	const after = await editSource(before, { kind: "setSource", source });
	const { nodes } = await projectGraph(before, identity);
	assert.deepEqual(
		(await projectGraph(after, identity)).nodes.map((n) => n.id),
		nodes.map((n) => n.id),
	);
});

test(
	"reject invalid, ambiguous and unrepresentable drafts before evaluation",
	real,
	async () => {
		const before = await trackSource(code);
		const { nodes } = await projectGraph(before, identity);
		for (const expression of [
			"trips +",
			'"broken',
			"first.take 1",
			"count.take 2",
			"x -> x",
			"trips.take trips",
			"trips.",
			"(",
		]) {
			await assert.rejects(
				editSource(before, {
					kind: "setSource",
					source: code.replace("trips.take 1", expression),
				}),
				undefined,
				expression,
			);
			await assert.rejects(
				editSource(before, {
					kind: "setExpression",
					nodeId: nodes[1].id,
					expression,
				}),
				undefined,
				expression,
			);
		}
		for (const source of [
			before,
			code.replace("first =", "trips ="),
			code.replace("main =", "main trips ="),
			code.replace("    count\n", ""),
		]) {
			await assert.rejects(editSource(before, { kind: "setSource", source }));
		}
		for (const value of ["trips", "[] []", "[", "[]\n    evil = 1"]) {
			await assert.rejects(
				editSource(before, { kind: "create", name: "ages", values: [value] }),
			);
		}
	},
);

test(
	"creation cannot capture a reference in the final result",
	real,
	async () => {
		const source = await trackSource(
			code.replace("    count\n", "    helper count\n"),
		);
		await assert.rejects(
			editSource(source, { kind: "create", name: "helper", values: ["[]"] }),
			/result/,
		);
	},
);
test("derive unaliased module paths from imports", real, async () => {
	const { imports } = await projectGraph(
		await trackSource(
			"import Standard.Base.Data.Vector\nfrom Standard.Base.Data import Map\n" +
				code,
		),
		identity,
	);
	assert.ok(imports.includes("Standard.Base.Data.Vector"));
	assert.ok(imports.includes("Standard.Base.Data.Map"));
});
