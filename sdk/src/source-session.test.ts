import { expect, it } from "vitest";
import { approves } from "./source-session";

const pair = (from: string, to: string) => ({ from, to });

it("accepts the renames that were shown, in any order", () => {
	const shown = [pair("a", "b"), pair("b", "a")];
	expect(approves(shown, shown)).toBe(true);
	expect(approves([...shown].reverse(), shown)).toBe(true);
	expect(approves(shown.slice(1), shown)).toBe(false);
	expect(approves([], shown)).toBe(false);
});

it("does not let one approved rename stand for two", () => {
	// Two steps share a name, so the same pair can appear twice.
	const approved = [pair("a", "b"), pair("a", "c"), pair("b", "a")];
	const now = [pair("a", "b"), pair("a", "b"), pair("b", "a")];
	expect(approves(approved, now)).toBe(false);
	expect(approves(now, approved)).toBe(false);
	expect(approves([...now].reverse(), now)).toBe(true);
});
