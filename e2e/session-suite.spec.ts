import { expect, test } from "@playwright/test";
import { type Difference, judge, skipped } from "./session-suite";

const listed: Difference = {
	id: "focus",
	studio: "Bike",
	interaction: 1,
	today: "Focus stays on Add source.",
	row: 1,
	slice: 7,
};
const focus = (value: string) => ({
	approved: async (check: typeof expect) => {
		await check.poll(() => value).toBe("new card");
	},
	today: async (check: typeof expect) => {
		await check.poll(() => value).toBe("Add source");
	},
});
const bike = (differences: readonly Difference[]) =>
	judge("Bike", 1, differences, expect.configure({ timeout: 200 }));

test("a project without a listed difference must behave as approved", async () => {
	const { behaves, finish } = bike([]);
	expect(await behaves("focus", focus("new card"))).toBe(true);
	await expect(behaves("focus", focus("Add source"))).rejects.toThrow();
	finish();
});
test("a listed difference passes only while today's behaviour is as recorded", async () => {
	const { behaves, finish } = bike([listed]);
	expect(await behaves("focus", focus("Add source"))).toBe(false);
	finish();
	await expect(behaves("focus", focus("nothing"))).rejects.toThrow();
});
test("a difference that is gone fails until its entry is removed", async () => {
	const { behaves } = bike([listed]);
	await expect(behaves("focus", focus("new card"))).rejects.toThrow(
		/Remove "focus" for Bike/,
	);
	// Loose wording of today's behaviour must not hide that both hold.
	await expect(
		behaves("focus", { ...focus("new card"), today: async () => {} }),
	).rejects.toThrow(/Remove "focus" for Bike/);
});
test("an entry that its interaction never checks fails", () => {
	expect(bike([listed]).finish).toThrow(/never checked "focus"/);
	expect(judge("Enso", 1, [listed], expect).finish).not.toThrow();
	expect(judge("Bike", 2, [listed], expect).finish).not.toThrow();
});
test("a skip fails once the project can do it", async () => {
	const skip = {
		studio: "Bike",
		interaction: 6,
		reason: "No optional argument.",
	} as const;
	await skipped(skip, async () => false);
	await expect(skipped(skip, async () => true)).rejects.toThrow(
		/Bike can now do interaction 6/,
	);
});
