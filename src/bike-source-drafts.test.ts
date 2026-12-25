import { canEdit, sourceSession, WorkflowSession } from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it, vi } from "vitest";
import { bikeCapabilities } from "./bike-capabilities";
import { bikeGraph } from "./bike-graph";
import { bikeEngine, bikeSnapshot } from "./test/bike-fixture";

const original = evaluateBikeTrips(200).source;
const changed = original.replace("minimum = 200", "minimum = 160");
const later = original.replace("minimum = 200", "minimum = 300");
// Each name moves to the other number, so its identity is ambiguous.
const swapped = "minimum = 1\nhigher = 2";
const ambiguous = "higher = 1\nminimum = 2";
const mapping = [
	{ from: "minimum", to: "higher" },
	{ from: "higher", to: "minimum" },
];

function open(source?: string) {
	const { engine, evaluate, hold } = bikeEngine(source);
	const session = sourceSession(engine);
	const { source: code } = session;
	if (!code) throw Error("Expected editable Code");
	return { session, engine, evaluate, hold, code };
}
const rename = (session: ReturnType<typeof open>["session"]) => ({
	graphId: session.read().graph.graphId,
	baseRevision: session.read().graph.revision,
	commands: [{ kind: "rename" as const, nodeId: "minimum", name: "limit" }],
});

it("keeps typed text as a draft without running it, and blocks graph edits", async () => {
	const { session, code, evaluate } = open();
	const before = session.read();
	expect(code.submitDelay).toBe(0);
	code.change(changed);
	const state = session.read();
	expect(state.draft).toEqual({
		source: changed,
		baseRevision: 0,
		status: "editing",
	});
	expect(state.graph).toBe(before.graph);
	expect(state.document).toBe(before.document);
	expect(state.history).toBe(before.history);
	expect(canEdit(state)).toBe(false);
	const conflict = { status: "conflict", revision: 0 };
	expect(await session.commit(rename(session))).toEqual(conflict);
	expect(await session.undo()).toEqual(conflict);
	expect(evaluate).not.toHaveBeenCalled();
});
it("commits submitted Code as one step and clears the draft with it", async () => {
	const { session, code, hold } = open();
	const { release } = hold();
	code.change(changed);
	const statuses: unknown[] = [];
	session.subscribe(() => {
		const { draft, document } = session.read();
		statuses.push([draft?.status, document?.source === changed]);
	});
	const submitted = code.submit();
	expect(session.read().draft?.status).toBe("pending");
	expect(session.read().pending).toBeUndefined();
	release();
	expect(await submitted).toMatchObject({
		status: "committed",
		revision: session.read().graph.revision,
	});
	expect(statuses).toEqual([
		["pending", false],
		[undefined, true],
	]);
	expect(session.read().draft).toBeUndefined();
	expect(session.read().history.position).toBe(1);
	expect((await session.undo()).status).toBe("committed");
	expect(session.read().document?.source).toBe(original);
});
it("has nothing to submit without a draft or once the text is back to the original", async () => {
	const { session, code, evaluate } = open();
	expect(await code.submit()).toEqual({ status: "unchanged" });
	code.change(changed);
	code.change(original);
	expect(session.read().draft).toBeUndefined();
	expect(await code.submit()).toEqual({ status: "unchanged" });
	expect(session.read().history.position).toBe(0);
	expect(evaluate).not.toHaveBeenCalled();
});
it("keeps invalid Code with its reason until it is corrected", async () => {
	const { session, code } = open();
	const before = session.read();
	code.change("bad");
	const result = await code.submit();
	expect(result).toEqual({
		status: "rejected",
		message: "Line 1 — Expected a named assignment.",
	});
	expect(session.read().draft).toMatchObject({
		source: "bad",
		status: "invalid",
		diagnostic: "Line 1 — Expected a named assignment.",
	});
	expect(session.read().results).toBe(before.results);
	expect(session.read().document).toBe(before.document);
	code.change(changed);
	expect(session.read().draft).toEqual({
		source: changed,
		baseRevision: 0,
		status: "editing",
	});
	expect((await code.submit()).status).toBe("committed");
	expect(session.read().draft).toBeUndefined();
});
it("discards invalid Code and accepts edits again", async () => {
	const { session, code } = open();
	code.change("bad");
	await code.submit();
	code.discard();
	expect(session.read().draft).toBeUndefined();
	expect(session.read().document?.source).toBe(original);
	expect(canEdit(session.read())).toBe(true);
	expect((await session.commit(rename(session))).status).toBe("committed");
});
it("lets newer text supersede a submission even before it is submitted", async () => {
	const { session, code, hold } = open();
	const { release } = hold();
	code.change(changed);
	const first = code.submit();
	code.change(later);
	release();
	expect(await first).toEqual({ status: "superseded" });
	expect(session.read().draft).toMatchObject({
		source: later,
		status: "editing",
	});
	expect(session.read().document?.source).toBe(original);
	expect((await code.submit()).status).toBe("committed");
	expect(session.read().document?.source).toBe(later);
	expect(session.read().history.position).toBe(1);
});
it("ignores a submission that finishes after a discard or close", async () => {
	for (const action of ["discard", "close"] as const) {
		const { session, code, hold } = open();
		const { release } = hold();
		code.change(changed);
		const submitted = code.submit();
		if (action === "discard") code.discard();
		else session.close();
		const state = session.read();
		release();
		expect((await submitted).status).toBe(
			action === "discard" ? "superseded" : "conflict",
		);
		expect(session.read()).toBe(state);
		expect(state.document?.source).toBe(original);
	}
});
it("asks before reusing names and commits only once confirmed", async () => {
	const { session, code, evaluate } = open(swapped);
	code.change(ambiguous);
	const first = await code.submit();
	expect(first.status).toBe("confirm");
	if (first.status !== "confirm") return;
	expect(first.renames).toEqual(mapping);
	expect(session.read().draft).toMatchObject({
		source: ambiguous,
		status: "editing",
	});
	expect(session.read().document?.source).toBe(swapped);
	expect((await code.submit()).status).toBe("confirm");
	expect((await code.submit({ confirmRenames: first.renames })).status).toBe(
		"committed",
	);
	expect(session.read().document?.source).toBe(ambiguous);
	// Confirming does not run the same Code again.
	expect(evaluate).toHaveBeenCalledTimes(1);
});
it("asks again when the approved mapping is not the one that the draft has now", async () => {
	const { session, code } = open(swapped);
	code.change(ambiguous);
	const shown = await code.submit();
	if (shown.status !== "confirm") throw Error(shown.status);
	// The text changes while the question is on show, and maps the names differently.
	code.change("higher = 1\nother = 2");
	const next = await code.submit({ confirmRenames: shown.renames });
	if (next.status !== "confirm") throw Error(next.status);
	expect(next.renames).toEqual([
		{ from: "minimum", to: "higher" },
		{ from: "higher", to: "other" },
	]);
	expect(session.read().document?.source).toBe(swapped);
	expect(session.read().draft?.status).toBe("editing");
	// Part of a mapping, or none of it, approves nothing.
	for (const partial of [[], next.renames.slice(1)])
		expect((await code.submit({ confirmRenames: partial })).status).toBe(
			"confirm",
		);
	const reordered = [...next.renames].reverse();
	expect((await code.submit({ confirmRenames: reordered })).status).toBe(
		"committed",
	);
});
it("does not ask about a draft that reuses no names, whatever was approved", async () => {
	const { session, code } = open(swapped);
	code.change("minimum = 7\nhigher = 2");
	expect((await code.submit({ confirmRenames: mapping })).status).toBe(
		"committed",
	);
	expect(session.read().history.position).toBe(1);
});
it("marks a draft as conflicting when the document changes underneath it", async () => {
	const { session, code, hold, evaluate } = open();
	const { release } = hold();
	const write = session.commit(rename(session));
	code.change(changed);
	expect((await code.submit()).status).toBe("conflict");
	release();
	expect((await write).status).toBe("committed");
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "conflict",
	});
	expect((await code.submit()).status).toBe("conflict");
	code.change(later);
	expect(session.read().draft).toMatchObject({
		source: later,
		status: "conflict",
	});
	expect(evaluate).toHaveBeenCalledTimes(1);
	code.discard();
	expect(session.read().draft).toBeUndefined();
	expect(canEdit(session.read())).toBe(true);
});
it("keeps a draft usable when a card edit fails underneath it", async () => {
	const { session, code, hold } = open();
	const { fail } = hold();
	const write = session.commit(rename(session));
	code.change(changed);
	fail();
	expect((await write).status).toBe("rejected");
	expect(session.read().draft).toEqual({
		source: changed,
		baseRevision: 1,
		status: "editing",
	});
	expect((await code.submit()).status).toBe("committed");
});
it("shows Code typed directly into the engine as a draft", async () => {
	const { session, engine } = open();
	await engine.edit("bad");
	expect(session.read().draft).toMatchObject({
		source: "bad",
		status: "invalid",
	});
	expect(canEdit(session.read())).toBe(false);
	engine.discard();
	expect(session.read().draft).toBeUndefined();
});
it("changes nothing after closing", async () => {
	const { session, code } = open();
	session.close();
	const closed = session.read();
	code.change(changed);
	code.discard();
	expect(await code.submit()).toEqual({ status: "conflict", revision: 0 });
	expect(session.read()).toBe(closed);
});
it.each([[mapping], [undefined]])(
	"never lets a discarded submission act on the same text submitted again (confirmed %j)",
	async (confirmRenames) => {
		const { session, code, hold } = open(swapped);
		const { release } = hold();
		code.change(ambiguous);
		const discarded = code.submit({ confirmRenames });
		code.discard();
		code.change(ambiguous);
		expect((await code.submit()).status).toBe("confirm");
		const waiting = session.read();
		let notified = 0;
		session.subscribe(() => {
			notified++;
		});
		release();
		expect(await discarded).toEqual({ status: "superseded" });
		expect(session.read()).toBe(waiting);
		expect(notified).toBe(0);
		expect(waiting.document?.source).toBe(swapped);
		expect((await code.submit({ confirmRenames: mapping })).status).toBe(
			"committed",
		);
	},
);
it("hides the log of a superseded run after a discard, but shows it for the same text", async () => {
	const { session, code, hold } = open();
	const { logs } = session.read();
	const { fail } = hold();
	code.change(changed);
	const first = code.submit();
	code.change(later);
	fail();
	await first;
	code.discard();
	expect(session.read().logs).toBe(logs);

	code.change("bad");
	await code.submit();
	const failed = session.read().logs;
	expect(failed).not.toEqual(logs);
	code.change(later);
	code.change("bad");
	expect((await code.submit()).status).toBe("rejected");
	expect(session.read().logs).toBe(failed);
});
it("shows the log when the text of an abandoned run is submitted again", async () => {
	const { session, code, hold } = open();
	const { fail } = hold();
	code.change(changed);
	const first = code.submit();
	code.change(later);
	fail();
	await first;
	code.change(changed);
	expect(await code.submit()).toEqual({
		status: "rejected",
		message: "Query failed.",
	});
	expect(session.read().draft?.status).toBe("invalid");
	expect(session.read().logs).toEqual(["Revision 1 failed · Query failed."]);
});
it("keeps the text but stops showing Code as running once closed", () => {
	const { session, code, hold } = open();
	hold();
	code.change(changed);
	void code.submit();
	session.close();
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "editing",
	});
});
it("can submit or discard Code that the engine evaluated on its own", async () => {
	const { session, engine, code } = open();
	await engine.edit(changed);
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "editing",
	});
	expect((await code.submit()).status).toBe("committed");
	expect(session.read().document?.source).toBe(changed);
	await engine.edit(later);
	code.discard();
	expect(session.read().draft).toBeUndefined();
	expect(canEdit(session.read())).toBe(true);
});
function legacy(result = ambiguous) {
	const { snapshot } = bikeEngine(swapped).engine.read();
	const engine = new WorkflowSession(snapshot, {
		graph: (s) => bikeGraph("bike", s),
		components: () => [],
		capabilities: (s) => bikeCapabilities(s, true),
		planGraphEdit() {
			throw Error("Unused.");
		},
		patch: () => result,
		evaluate: async (source) => bikeSnapshot(source),
		close() {},
	});
	return { engine, session: sourceSession(engine) };
}
it("can discard a legacy card edit that waits for renames to be confirmed", async () => {
	const { engine, session } = legacy();
	await engine.change({ id: "minimum", name: "higher" });
	expect(session.read().pending).toBeUndefined();
	expect(session.read().draft).toMatchObject({
		source: ambiguous,
		status: "editing",
	});
	session.source?.discard();
	expect(canEdit(session.read())).toBe(true);
	expect(session.read().document?.source).toBe(swapped);
});
it("stops showing a legacy card edit as pending when text was typed meanwhile", async () => {
	const { engine, session } = legacy();
	const edit = engine.change({ id: "minimum", name: "higher" });
	session.source?.change("minimum = 5");
	expect(session.read().pending?.kind).toBe("edit");
	await edit;
	expect(session.read().pending).toBeUndefined();
	expect(session.read().draft?.source).toBe("minimum = 5");
	session.source?.discard();
	expect(canEdit(session.read())).toBe(true);
});
it("shows a card edit that starts on the engine after text was typed", async () => {
	const { session, engine, code, hold } = open();
	code.change(changed);
	const { release } = hold();
	const write = engine.commitGraphEdit(rename(session));
	expect(session.read().pending).toEqual({ kind: "edit", nodeId: "minimum" });
	expect((await code.submit()).status).toBe("conflict");
	release();
	expect((await write).status).toBe("committed");
	expect(session.read().pending).toBeUndefined();
	expect(session.read().draft?.status).toBe("conflict");
});
it("does not claim a run that the engine had already started", async () => {
	const { session, engine, code, hold } = open();
	const { release } = hold();
	code.change(changed);
	const direct = engine.edit(later);
	code.change(later);
	const submitted = code.submit();
	expect(session.read().draft?.status).toBe("pending");
	release();
	await direct;
	expect(await submitted).toEqual({ status: "superseded" });
	expect(session.read().draft).toMatchObject({
		source: later,
		status: "editing",
	});
	expect((await code.submit()).status).toBe("committed");
	expect(session.read().document?.source).toBe(later);
});
it("shows a legacy card edit as pending until it is applied", async () => {
	const { engine, session } = legacy("minimum = 5");
	const seen: unknown[] = [];
	session.subscribe(() => {
		const { pending, draft, document } = session.read();
		seen.push([pending?.kind, draft?.status, document?.source]);
	});
	await engine.change({ id: "minimum", name: "minimum" });
	expect(seen).toEqual([
		["edit", undefined, swapped],
		[undefined, undefined, "minimum = 5"],
	]);
});
it("keeps typed text when the engine has been closed by its owner", async () => {
	const { session, engine, code } = open();
	code.change(changed);
	engine.close();
	const before = session.read();
	expect(await code.submit()).toEqual({ status: "conflict", revision: 0 });
	expect(session.read()).toBe(before);
	expect(before.draft?.source).toBe(changed);
	// Closing projects the state again, so the text must really be kept.
	session.close();
	expect(session.read().draft?.source).toBe(changed);
});
it("never commits text that an engine subscriber put in its place", async () => {
	const { session, engine, code } = open();
	let replaced = false;
	engine.subscribe(() => {
		if (replaced || engine.read().status !== "pending") return;
		replaced = true;
		void engine.edit(later);
	});
	code.change(changed);
	expect(await code.submit()).toEqual({ status: "superseded" });
	await vi.waitFor(() =>
		expect(session.read().draft).toMatchObject({
			source: later,
			status: "editing",
		}),
	);
	expect(session.read().document?.source).toBe(original);
});
it("shows the log of hidden Code once the engine applies it", async () => {
	const { session, engine, code } = open();
	code.change(changed);
	await engine.edit("minimum = 5");
	engine.apply();
	expect(session.read().document?.source).toBe("minimum = 5");
	expect(session.read().logs).toEqual(["Parsed 11 characters."]);
});
it("does not report a commit when the engine was closed before renames were confirmed", async () => {
	const { session, engine, code } = open(swapped);
	code.change(ambiguous);
	expect((await code.submit()).status).toBe("confirm");
	engine.close();
	expect(await code.submit({ confirmRenames: mapping })).toEqual({
		status: "conflict",
		revision: 0,
	});
	expect(session.read().document?.source).toBe(swapped);
	expect(session.read().draft?.source).toBe(ambiguous);
});
it("does not report a commit for Code that a closed engine had evaluated", async () => {
	const { session, engine, code } = open();
	await engine.edit(changed);
	engine.close();
	expect(await code.submit()).toEqual({ status: "conflict", revision: 0 });
	expect(session.read().document?.source).toBe(original);
});
it("stops showing Code as running when the engine is closed during the run", async () => {
	const { session, engine, code, hold } = open();
	const { release } = hold();
	code.change(changed);
	const submitted = code.submit();
	engine.close();
	release();
	expect(await submitted).toEqual({ status: "conflict", revision: 0 });
	expect(session.read().draft).toMatchObject({
		source: changed,
		status: "editing",
	});
});
it("keeps a superseded run's log hidden when later text is submitted twice", async () => {
	const { session, code, hold } = open();
	const { logs } = session.read();
	const first = hold();
	code.change("minimum = 7");
	const superseded = code.submit();
	code.change(changed);
	first.fail();
	await superseded;
	const second = hold();
	const running = code.submit();
	code.change(later);
	code.change(changed);
	const again = code.submit();
	expect(session.read().logs).toEqual(logs);
	second.release();
	await Promise.all([running, again]);
	expect(session.read().document?.source).toBe(changed);
});
it("recovers when an engine subscriber discards and runs the same text again", async () => {
	const { session, engine, code, hold } = open();
	let replaced = false;
	let release = () => {};
	engine.subscribe(() => {
		if (replaced || engine.read().status !== "pending") return;
		replaced = true;
		engine.discard();
		({ release } = hold());
		void engine.edit(changed);
	});
	code.change(changed);
	expect(await code.submit()).toEqual({ status: "superseded" });
	release();
	await vi.waitFor(() => expect(engine.read().status).toBe("draft"));
	expect(session.read().draft?.status).toBe("editing");
	expect((await code.submit()).status).toBe("committed");
	expect(session.read().document?.source).toBe(changed);
});
it("announces Code once when the engine's owner applies it during the run", async () => {
	const { session, engine, code } = open();
	engine.subscribe(() => {
		if (engine.read().status === "draft") engine.apply();
	});
	code.change(changed);
	let applied = 0;
	session.subscribe(() => {
		if (session.read().document?.source === changed) applied++;
	});
	await code.submit();
	expect(applied).toBe(1);
	expect(session.read().draft).toBeUndefined();
});
