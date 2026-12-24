import { expect, it } from "vitest";
import { bindArgument, missingArguments, startCall } from "./arguments";
import { CallSession } from "./index";

const op = {
	name: "zip",
	arguments: [
		{ label: "right", editor: "feed" as const, choices: ["tail"] },
		{ label: "prefix", optional: true, choices: [], editor: "text" as const },
	],
	defaults: ["", ""],
};
it("stages a uniquely named call without filling a required feed or running", () => {
	const call = startCall(op, ["zip"]);
	expect(call.name).toBe("zip2");
	expect(missingArguments(op, call.values)).toEqual(["right"]);
	expect(() => bindArgument(op, call.values, 0, "wrong")).toThrow();
	const values = bindArgument(op, call.values, 0, "tail");
	expect(missingArguments(op, values)).toEqual([]);
	expect(bindArgument(op, values, 1, '""')).toEqual(["tail", '""']);
	expect(values).toEqual(["tail", ""]);
});

it("does not choose the first compatible producer for a new card", () => {
	expect(startCall({ ...op, defaults: ["tail", ""] }, []).values).toEqual([
		"",
		"",
	]);
});

it("requires a deliberate choice even with a suggested connection", () =>
	expect(
		startCall(
			{
				name: "filter",
				arguments: [
					{ label: "minimum", choices: ["n"], literal: true, feeds: ["n"] },
				],
				defaults: ["n"],
			},
			[],
		).values,
	).toEqual([""]));

import { argumentTargets, feedPort, refreshFeed } from "./arguments";

it("retains the same output on rename and previews incompatible drops", () => {
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { history: true, execution: true, source: true },
		nodes: ["tail", "count"].map((name) => ({
			id: name,
			name,
			inputs: [],
			outputs: [{ id: "result", type: name === "tail" ? "Table" : "Integer" }],
		})),
	};
	const mixed = {
		label: "right",
		editor: "expression" as const,
		choices: ["tail"],
		feeds: ["tail"],
	};
	const sig = { ...op, arguments: [mixed] };
	expect(bindArgument(sig, [""], 0, " tail ")).toEqual(["tail"]);
	expect(bindArgument(sig, [""], 0, '" tail "')).toEqual(['" tail "']);
	expect(bindArgument(sig, [""], 0, " tail + 1 ")).toEqual([" tail + 1 "]);
	const port = feedPort(graph, op.arguments[0], "tail");
	expect(feedPort(graph, mixed, " tail ")).toEqual(port);
	expect(feedPort(graph, mixed, '" tail "')).toBeUndefined();
	expect(port).toEqual({ nodeId: "tail", portId: "result" });
	expect(
		refreshFeed(
			{ ...graph, nodes: graph.nodes.map((n) => ({ ...n, name: "renamed" })) },
			{ label: "right", editor: "feed", choices: ["renamed"] },
			port,
			"tail",
		),
	).toBe("renamed");
	for (const portId of ["right", "#1"]) {
		const bound = { ...sig, arguments: [{ ...mixed, portId }] };
		expect(
			argumentTargets(graph, { nodeId: "tail", portId: "result" }, [
				{ id: "zip", name: "zip", op: bound, values: ["tail"] },
			]),
		).toEqual([]);
	}
	const same = argumentTargets(graph, { nodeId: "tail", portId: "result" }, [
		{ id: "zip", name: "zip", op, values: ["tail", ""] },
	]);
	expect(same[0]?.preview.status).toBe("unchanged");
	const targets = argumentTargets(
		graph,
		{ nodeId: "count", portId: "result" },
		[{ id: "zip", name: "zip", op }],
	);
	expect(targets[0]?.preview).toMatchObject({
		status: "rejected",
		message: expect.stringContaining("right"),
	});
});

it("clears a missing feed even without an output reference", () =>
	expect(
		refreshFeed(
			{
				graphId: "g",
				revision: 2,
				nodes: [],
				capabilities: { history: true, execution: true, source: true },
			},
			op.arguments[0],
			undefined,
			"deleted",
		),
	).toBe(""));

const zipDraft = {
	id: "draft",
	name: "zip",
	op: { ...op, id: "zip", label: "Zip", validate: () => undefined },
	values: ["", ""],
};

it("orders draft undo and redo around confirmed wire edits despite rediscovery", async () => {
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [],
		capabilities: { history: true, execution: true, source: true },
	};
	const session = new CallSession(graph, 2);
	const first = { ...zipDraft, graphId: "g", revision: 1 };
	const never = async () => {
		throw Error("Incomplete draft ran");
	};
	await session.update(first, never);
	const swapped = { ...graph, revision: 2 };
	session.sync(swapped, 3);
	const refreshed = { ...first, revision: 2 };
	session.refresh(swapped, first, refreshed);
	expect(session.undo()).toBe(false);
	expect(session.read().drafts).toEqual([refreshed]);
	const last = { ...refreshed, id: "last" };
	await session.update(last, never);
	session.discard(refreshed);
	expect(session.restore()).toBe(true);
	expect(session.undo()).toBe(true);
	expect(session.read().drafts).toEqual([refreshed]);
	expect(session.undo()).toBe(false);
	session.sync({ ...graph, revision: 3 }, 2);
	expect(session.restore()).toBe(false);
	expect(session.undo()).toBe(true);
	expect(session.restore()).toBe(true);
	expect(session.restore()).toBe(false);
	session.sync({ ...graph, revision: 4 }, 3);
	expect(session.restore()).toBe(true);
	expect(session.read().drafts).toEqual([refreshed, last]);
	expect(session.undo()).toBe(true);
	session.sync({ ...graph, revision: 5 }, 4);
	expect(session.read().removed).toEqual([]);
	expect(session.restore()).toBe(false);
});
it("observes incomplete cards, local history and one pending write through a conflict", async () => {
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [],
		capabilities: { history: true, execution: true, source: true },
	};
	const session = new CallSession(graph);
	const events: (string | undefined)[] = [];
	const stop = session.subscribe(() => events.push(session.read().pending));
	const card = { ...zipDraft, graphId: "g", revision: 1 };
	let reject!: (e: Error) => void;
	const gate = new Promise<void>((_, fail) => {
		reject = fail;
	});
	let runs = 0;
	const write = () => {
		runs++;
		return gate;
	};
	await session.update(card, write);
	session.undo();
	expect(session.read().removed).toEqual([card]);
	session.restore();
	expect(runs).toBe(0);
	const ready = { ...card, values: ["tail", ""] };
	const saving = session.update(ready, write);
	expect(session.read().pending).toBe(card.id);
	session.undo();
	expect(session.read().removed).toEqual([]);
	await session.update(ready, write);
	expect(runs).toBe(1);
	reject(Error("Workflow changed"));
	await saving;
	expect(session.read().drafts).toMatchObject([
		{ values: ready.values, error: "Workflow changed" },
	]);
	expect(events.filter(Boolean)).toEqual([card.id]);
	expect(session.read().pending).toBeUndefined();
	stop();
	const count = events.length;
	session.undo();
	expect(events).toHaveLength(count);
});

it("ignores a late refresh from an older graph and never writes a different project", async () => {
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [],
		capabilities: { history: true, execution: true, source: true },
	};
	const session = new CallSession(graph);
	const card = { ...zipDraft, graphId: "g", revision: 1 };
	let runs = 0;
	const write = async () => {
		runs++;
	};
	await session.update(card, write);
	session.sync({ ...graph, revision: 3 });
	session.refresh({ ...graph, revision: 2 }, card, { ...card, revision: 2 });
	session.refresh({ ...graph, revision: 2 }, card, {
		...card,
		revision: 2,
		stale: true,
		error: "old failure",
	});
	expect(session.read().drafts[0]).toBe(card);
	await session.update(
		{ ...card, graphId: "other", values: ["tail", ""] },
		write,
	);
	expect(runs).toBe(0);
	expect(session.read().drafts[0]?.stale).toBe(true);
});

it("blocks a graph-bound draft after losing the graph but permits graphless calls", async () => {
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [],
		capabilities: { history: true, execution: true, source: true },
	};
	const session = new CallSession(graph);
	const card = { ...zipDraft, graphId: "g", revision: 1 };
	let runs = 0;
	const write = async () => {
		runs++;
	};
	await session.update(card, write);
	session.sync(undefined);
	const values = ["tail", ""];
	await session.update({ ...card, values }, write);
	expect(runs).toBe(0);
	expect(session.read().drafts).toMatchObject([{ stale: true, values }]);
	await new CallSession().update({ ...zipDraft, values }, write);
	expect(runs).toBe(1);
});

it("isolates a failing subscriber from immediate writes and later observers", async () => {
	const session = new CallSession();
	const events: (string | undefined)[] = [];
	session.subscribe(() => {
		throw Error("observer failed");
	});
	session.subscribe(() => events.push(session.read().pending));
	let runs = 0;
	await session.update(
		{ ...zipDraft, values: ["tail", ""] },
		async () => {
			runs++;
			expect(session.read().drafts).toEqual([]);
		},
		false,
	);
	expect(runs).toBe(1);
	expect(session.read().drafts).toEqual([]);
	expect(events).toEqual(["draft", undefined]);
	expect(session.read().pending).toBeUndefined();
});

const changes = ["disconnect", "switch", "advance", "same"] as const;
it.each(
	changes.flatMap((change) =>
		[true, false].flatMap((showPending) =>
			[true, false].map((restore) => ({ change, showPending, restore })),
		),
	),
)(
	"rechecks the graph after pending subscribers run ($change, showPending=$showPending, restore=$restore)",
	async ({ change, showPending, restore }) => {
		const graph = {
			graphId: "g",
			revision: 1,
			nodes: [],
			capabilities: { history: true, execution: true, source: true },
		};
		const session = new CallSession(graph);
		const next = {
			disconnect: undefined,
			switch: { ...graph, graphId: "other" },
			advance: { ...graph, revision: 2 },
			same: { ...graph },
		};
		let notified = false;
		session.subscribe(() => {
			if (notified || !session.read().pending) return;
			notified = true;
			session.sync(next[change]);
			if (restore) session.sync(graph);
		});
		const card = {
			...zipDraft,
			graphId: "g",
			revision: 1,
			values: ["tail", ""],
		};
		let writes = 0;
		await session.update(
			card,
			async () => {
				writes++;
			},
			showPending,
		);
		expect(session.read().pending).toBeUndefined();
		expect(session.read().removed).toEqual([]);
		if (change === "same") {
			expect(writes).toBe(1);
			expect(session.read().drafts).toEqual([]);
		} else {
			expect(writes).toBe(0);
			expect(session.read().drafts).toMatchObject([
				{
					...card,
					stale: true,
					error: expect.stringContaining("Workflow changed"),
				},
			]);
		}
	},
);

it("keeps an empty card ID pending through overlapping edits and history actions", async () => {
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: [],
		capabilities: { history: true, execution: true, source: true },
	};
	const session = new CallSession(graph);
	const card = {
		...zipDraft,
		id: "",
		graphId: "g",
		revision: 1,
		values: ["tail", ""],
	};
	let finish!: () => void;
	const gate = new Promise<void>((resolve) => {
		finish = resolve;
	});
	const saving = session.update(card, () => gate);
	const pending = session.read();
	expect(pending.pending).toBe("");
	let writes = 0;
	const again = () =>
		session.update({ ...card, id: "second" }, async () => {
			writes++;
		});
	await again();
	expect(writes).toBe(0);
	session.refresh(graph, card, { ...card, name: "changed" });
	session.discard(card);
	session.undo();
	session.restore();
	expect(session.read()).toBe(pending);
	finish();
	await saving;
	expect(session.read().pending).toBeUndefined();
	await again();
	expect(writes).toBe(1);
});

it("cancels only the rejected field on an existing call without creating a redo entry", async () => {
	const session = new CallSession();
	const reject = async () => {
		throw Error("Rejected");
	};
	const existing = {
		...zipDraft,
		existing: true,
		op: { ...zipDraft.op, defaults: ["tail", ""] },
	};
	await session.update({ ...existing, values: ["tail", '"bad"'] }, reject);
	function rejectedDraft() {
		const draft = session.read().drafts[0];
		if (!draft) throw Error("Expected a rejected edit");
		return draft;
	}
	const failed = rejectedDraft();
	expect(failed.error).toBe("Rejected");
	session.cancelArgument(failed, 0);
	expect(session.read().drafts).toEqual([failed]);
	session.cancelArgument(failed, 1);
	expect(session.read().drafts).toEqual([]);
	expect(session.read().removed).toEqual([]);
	expect(session.restore()).toBe(false);
	await session.update({ ...existing, values: ["other", '"bad"'] }, reject);
	const both = rejectedDraft();
	expect(session.cancelArgument(both, 1)).toMatchObject({ value: "" });
	// The other edit stays rejected, so Escape can still cancel it.
	const kept = rejectedDraft();
	expect(kept).toEqual({
		...both,
		values: ["other", ""],
		// "Rejected" described the edit that was just cancelled.
		error: "Other argument changes have not been applied.",
	});
	expect(session.cancelArgument(kept, 0)).toMatchObject({ value: "tail" });
	expect(session.read().drafts).toEqual([]);
	expect(session.read().removed).toEqual([]);
});

it("restores the confirmed feed when cancelling one of several rejected fields", async () => {
	const port = (nodeId: string) => ({ nodeId, portId: "result" });
	const graph = {
		graphId: "g",
		revision: 1,
		nodes: ["tail", "other"].map((id) => ({
			id,
			name: id,
			inputs: [],
			outputs: [{ id: "result", type: "Table" }],
		})),
		capabilities: { source: true, history: true, execution: true },
	} as unknown as import("./graph").GraphSnapshot;
	const session = new CallSession(graph);
	await session.update(
		{
			...zipDraft,
			graphId: "g",
			revision: 1,
			existing: true,
			choiceGraph: graph,
			op: {
				...zipDraft.op,
				arguments: zipDraft.op.arguments.map((a, i) =>
					i
						? a
						: { ...a, choices: ["tail", "other"], feeds: ["tail", "other"] },
				),
				defaults: ["tail", ""],
			},
			values: ["other", '"bad"'],
			ports: [port("other"), undefined],
		},
		async () => {
			throw Error("Rejected");
		},
	);
	const failed = session.read().drafts[0];
	if (!failed) throw Error("Expected a rejected edit");
	session.cancelArgument(failed, 0);
	expect(session.read().drafts[0]).toMatchObject({
		values: ["tail", '"bad"'],
		ports: [port("tail"), undefined],
	});
});

it("publishes fresh wire metadata at the same revision exactly once", () => {
	const graph = {
		graphId: "g",
		revision: 2,
		nodes: [],
		capabilities: { source: true, history: true, execution: true },
	};
	const updated = {
		...graph,
		capabilities: { ...graph.capabilities, connect: true },
	};
	const store = new CallSession(graph);
	let updates = 0;
	store.subscribe(() => updates++);
	store.sync(updated);
	store.sync(updated);
	expect(updates).toBe(1);
	expect(store.read().graph).toBe(updated);
});
