import { canEdit, sourceSession } from "@analytics-studio/sdk";
import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { bikeEngine } from "./test/bike-fixture";

const original = evaluateBikeTrips(200).source;
const changed = original.replace("minimum = 200", "minimum = 160");
const later = original.replace("minimum = 200", "minimum = 300");
// Each name moves to the other number, so its identity is ambiguous.
const swapped = "minimum = 1\nhigher = 2";
const ambiguous = "higher = 1\nminimum = 2";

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
	expect(first.renames).toEqual([
		{ from: "minimum", to: "higher" },
		{ from: "higher", to: "minimum" },
	]);
	expect(session.read().draft).toMatchObject({
		source: ambiguous,
		status: "editing",
	});
	expect(session.read().document?.source).toBe(swapped);
	expect((await code.submit()).status).toBe("confirm");
	expect((await code.submit({ confirmRenames: true })).status).toBe(
		"committed",
	);
	expect(session.read().document?.source).toBe(ambiguous);
	// Confirming does not run the same Code again.
	expect(evaluate).toHaveBeenCalledTimes(1);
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
