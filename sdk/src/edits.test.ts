import { expect, it, vi } from "vitest";
import {
	editProblem,
	type GraphCommand,
	type GraphEdit,
	serializeGraphEdit,
	stepGraph,
	WorkflowSession,
	type WorkflowSnapshot,
} from "./index";

it("explains an edit that was not confirmed, and claims no more than is known", () => {
	const summary = { description: "Edit", affected: [] };
	expect(
		editProblem({ status: "committed", revision: 1, ...summary }),
	).toBeUndefined();
	expect(editProblem({ status: "unchanged" })).toBeUndefined();
	expect(editProblem({ status: "conflict", revision: 1 })).toBe(
		"Workflow changed. Start the edit again.",
	);
	expect(editProblem({ status: "rejected", message: "Name in use." })).toBe(
		"Name in use.",
	);
	expect(editProblem({ status: "rejected", message: " " })).toBe(
		"Could not apply the edit.",
	);
	expect(editProblem({ status: "unknown", message: "Reopen it." })).toBe(
		"Reopen it. Your change may have been saved.",
	);
});
function document(source: string): WorkflowSnapshot {
	return { source, steps: [], logs: [] };
}

function setup(
	evaluate = async (source: string) => document(source),
	report?: (e: unknown) => void,
) {
	const run = vi.fn(evaluate);
	const session = new WorkflowSession(
		document("original"),
		{
			graph: ({ source }) => ({
				graphId: "names",
				capabilities: { source: true, history: true, execution: false },
				nodes: [
					{
						id: source === "broken" ? "" : "item",
						name: source,
						inputs: [],
						outputs: [],
					},
				],
			}),
			planGraphEdit(snapshot, commands) {
				let source = snapshot.source;
				for (const command of commands) {
					if (
						command.kind !== "rename" ||
						command.nodeId !== "item" ||
						!command.name
					)
						throw Error("Invalid rename");
					source = command.name;
				}
				return {
					source,
					description: "Rename to " + source,
					affected: ["item"],
				};
			},
			evaluate: run,
			close() {},
		},
		report,
	);
	const request = (...names: string[]): GraphEdit => ({
		graphId: "names",
		baseRevision: session.read().revision,
		commands: names.map((name) => ({ kind: "rename", nodeId: "item", name })),
	});
	return { session, request, run };
}

it("previews without executing and applies a batch in a single history entry", async () => {
	const { session, request, run } = setup();
	const initial = session.read();
	const batch = request("middle", "final");
	const states: string[] = [];
	session.subscribe(() => states.push(session.read().status));
	expect(session.previewGraphEdit(batch)).toEqual({
		status: "ready",
		description: "Rename to final",
		affected: ["item"],
	});
	expect(session.read()).toBe(initial);
	expect(run).not.toHaveBeenCalled();
	expect(
		await session.commitGraphEdit(JSON.parse(JSON.stringify(batch))),
	).toMatchObject({ status: "committed", revision: 1 });
	expect(run).toHaveBeenCalledExactlyOnceWith("final");
	expect(states).toEqual(["pending", "applied"]);
	expect(session.readGraph()?.nodes[0]?.name).toBe("final");
	session.undo();
	expect(session.read().source).toBe("original");
	expect(session.canUndo).toBe(false);
	expect(await session.commitGraphEdit(batch)).toEqual({
		status: "conflict",
		revision: 2,
	});
	session.redo();
	expect(session.read().source).toBe("final");
	session.undo();
	await session.commitGraphEdit(request("branch"));
	expect(session.canRedo).toBe(false);
});

it("rechecks the plan and rejects invalid batches, wrong graphs and no-ops without publishing", async () => {
	const { session, request, run } = setup();
	const original = session.read();
	expect(session.previewGraphEdit(request("ok")).status).toBe("ready");
	expect(await session.commitGraphEdit(request("ok", ""))).toEqual({
		status: "rejected",
		message: "Invalid rename",
	});
	expect(
		await session.commitGraphEdit({ ...request("ok"), graphId: "elsewhere" }),
	).toEqual({ status: "conflict", revision: 0 });
	expect(await session.commitGraphEdit(request())).toEqual({
		status: "unchanged",
	});
	expect(await session.commitGraphEdit(request("original"))).toEqual({
		status: "unchanged",
	});
	expect(session.read()).toBe(original);
	expect(run).not.toHaveBeenCalled();
});

it("rolls back evaluation and projection failures without losing redo", async () => {
	const { session, request } = setup(async (source) => {
		if (source === "invalid") throw Error("invalid");
		return document(source);
	});
	await session.commitGraphEdit(request("good"));
	session.undo();
	for (const name of ["invalid", "broken"]) {
		expect(await session.commitGraphEdit(request(name))).toMatchObject({
			status: "rejected",
		});
		expect(session.read().status).toBe("applied");
		expect(session.readGraph()?.nodes[0]?.name).toBe("original");
		expect(session.canRedo).toBe(true);
	}
});

it("a newer Code draft supersedes a pending commit and blocks new commands", async () => {
	let finish: () => void = () => {};
	const { session, request } = setup(async (source) => {
		if (source === "slow")
			await new Promise<void>((resolve) => {
				finish = resolve;
			});
		return document(source);
	});
	const commit = session.commitGraphEdit(request("slow"));
	expect(session.previewGraphEdit(request("blocked")).status).toBe("conflict");
	await session.edit("draft");
	finish();
	expect(await commit).toEqual({ status: "conflict", revision: 2 });
	expect(session.read()).toMatchObject({ status: "draft", source: "draft" });
	expect(await session.commitGraphEdit(request("blocked"))).toMatchObject({
		status: "conflict",
	});
	session.discard();
	expect(session.read().source).toBe("original");
});

it("a synchronous discard during pending notification prevents execution", async () => {
	const { session, request, run } = setup();
	session.subscribe(() => {
		if (session.read().status === "pending") session.discard();
	});
	expect(await session.commitGraphEdit(request("ignore"))).toEqual({
		status: "conflict",
		revision: 2,
	});
	expect(run).not.toHaveBeenCalled();
	session.close();
	expect(session.previewGraphEdit(request("closed")).status).toBe("conflict");
});

it("isolates failures during pending and final notifications, including the reporter", async () => {
	const report = vi.fn(() => {
		throw Error("reporter failed");
	});
	const { session, request, run } = setup(undefined, report);
	const observed: string[] = [];
	session.subscribe(() => {
		throw Error("listener failed");
	});
	session.subscribe(() => observed.push(session.read().status));
	expect(await session.commitGraphEdit(request("changed"))).toMatchObject({
		status: "committed",
	});
	expect(observed).toEqual(["pending", "applied"]);
	expect(report).toHaveBeenCalledTimes(2);
	expect(run).toHaveBeenCalledTimes(1);
	session.undo();
	expect(session.read().source).toBe("original");
});

it.each([NaN, Infinity, -Infinity, -0, 0, 1.5, null])(
	"checks numeric values before planning and JSON transport: %s",
	async (value) => {
		const { session, request, run } = setup();
		const batch: GraphEdit = {
			...request(),
			commands: [
				{ kind: "setValue", nodeId: "item", value },
				{
					kind: "setInput",
					target: { nodeId: "item", portId: "count" },
					binding: { kind: "literal", value },
				},
			],
		};
		for (const command of batch.commands) {
			const edit = { ...batch, commands: [command] };
			if (value === null || (Number.isFinite(value) && !Object.is(value, -0))) {
				expect(JSON.parse(serializeGraphEdit(edit))).toEqual(edit);
			} else {
				expect(() => serializeGraphEdit(edit)).toThrow(/finite/);
				const invalid = {
					status: "rejected",
					message: "Numeric values must be finite and cannot be negative zero.",
				};
				expect(session.previewGraphEdit(edit)).toEqual(invalid);
				expect(await session.commitGraphEdit(edit)).toEqual(invalid);
			}
		}
		expect(run).not.toHaveBeenCalled();
	},
);

it("does not publish after closing an in-flight graph edit", async () => {
	const { session, request } = setup();
	const commit = session.commitGraphEdit(request("new"));
	session.close();
	expect(await commit).toMatchObject({ status: "conflict" });
	expect(session.read().source).toBe("original");
});

it("keeps name reuse behind the existing Code confirmation", async () => {
	const step = {
		name: "same",
		expression: "1",
		result: { kind: "scalar" as const, value: 1 },
	};
	const session = new WorkflowSession(
		{ ...document("original"), steps: [{ ...step, id: "before" }] },
		{
			graph: () => ({
				graphId: "names",
				capabilities: { source: true, history: true, execution: false },
				nodes: [],
			}),
			planGraphEdit: () => ({
				source: "new",
				description: "replace",
				affected: ["before"],
			}),
			async evaluate() {
				return { ...document("new"), steps: [{ ...step, id: "after" }] };
			},
			close() {},
		},
	);
	const outcome = await session.commitGraphEdit({
		graphId: "names",
		baseRevision: 0,
		commands: [{ kind: "delete", nodeIds: ["before"] }],
	});
	expect(outcome).toMatchObject({
		status: "rejected",
		message: expect.stringMatching(/Confirm reused names/),
	});
	expect(session.read().source).toBe("original");
	expect(session.canUndo).toBe(false);
});

it("says where the document is readable again only after a failed evaluation", async () => {
	const step = {
		id: "n",
		name: "n",
		expression: "1",
		result: { kind: "scalar" as const, value: 1 },
	};
	const snapshot = (source: string) => ({ source, logs: [], steps: [step] });
	let fail: (error: Error) => void = () => {};
	const session = new WorkflowSession(snapshot("start"), {
		graph: (s) => stepGraph("g", s),
		planGraphEdit(_, [command]) {
			if (command?.kind !== "setExpression") throw Error("Unsupported.");
			return {
				source: command.expression,
				description: "Edit",
				affected: ["n"],
			};
		},
		evaluate: () =>
			new Promise((_, reject) => {
				fail = reject;
			}),
		close() {},
	});
	const edit = (command: GraphCommand) => ({
		graphId: "g",
		baseRevision: session.read().revision,
		commands: [command],
	});
	const change = {
		kind: "setExpression",
		nodeId: "n",
		expression: "x",
	} as const;
	expect(
		await session.commitGraphEdit(edit({ kind: "bypass", nodeIds: ["n"] })),
	).toEqual({ status: "rejected", message: "Unsupported." });
	const failed = session.commitGraphEdit(edit(change));
	fail(Error("Query failed"));
	expect(await failed).toEqual({
		status: "rejected",
		message: "Query failed",
		restored: 1,
	});
	expect(session.readGraph()?.revision).toBe(1);
	const discarded = session.commitGraphEdit(edit(change));
	session.discard();
	fail(Error("Late"));
	expect(await discarded).toEqual({ status: "conflict", revision: 3 });
});
const attachment = {
	index: 0,
	file: {
		name: "test.csv",
		size: 1,
		arrayBuffer: async () => new ArrayBuffer(1),
	},
};
it("rejects attachments before JSON serialization", () => {
	expect(() =>
		serializeGraphEdit({ ...setup().request("next"), attachment }),
	).toThrow(/attachment/i);
});
it("rejects an attachment before local planning and execution", async () => {
	const { session, request, run } = setup();
	const edit = { ...request("next"), attachment };
	expect(session.previewGraphEdit(edit).status).toBe("rejected");
	expect((await session.commitGraphEdit(edit)).status).toBe("rejected");
	expect(run).not.toHaveBeenCalled();
});
