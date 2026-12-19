import { expect, it } from "vitest";
import { type Cell, tablePreview } from "./table";

const preview = (values: Cell[]) =>
	tablePreview(
		[{ id: "trips", label: "Trips" }],
		values.map((value, i) => ({ id: String(i), cells: [value] })),
	);
it("profiles every row independently of preview coverage", () => {
	const table = preview(Array.from({ length: 150 }, (_, i) => i + 1));
	expect(table.rows).toHaveLength(100);
	expect(table.rowCount).toBe(150);
	expect(table.profiles[0]).toEqual({
		missing: 0,
		distinct: 150,
		minimum: 1,
		maximum: 150,
		mean: 75.5,
	});
});
it("excludes nulls while keeping zeros and duplicates", () => {
	expect(preview([0, null, 4]).profiles[0]).toEqual({
		missing: 1,
		distinct: 2,
		minimum: 0,
		maximum: 4,
		mean: 2,
	});
	expect(preview([1, null, 1, 4]).profiles[0]).toEqual({
		missing: 1,
		distinct: 2,
		minimum: 1,
		maximum: 4,
		mean: 2,
	});
	expect(preview([384, 212]).profiles[0]?.mean).toBe(298);
});
it("marks numeric statistics unavailable for empty, missing and text columns", () => {
	for (const values of [[], [null], ["a", "a", null], [1, "a"]])
		expect(preview(values).profiles[0]).toMatchObject({
			minimum: null,
			maximum: null,
			mean: null,
		});
});
it("preserves small terms through cancellation and avoids overflow", () => {
	const n = Number.MAX_SAFE_INTEGER;
	for (const input of [
		[n, 1, -n],
		[n, -n, 1],
		[1, -n, n],
	])
		expect(preview(input).profiles[0]?.mean).toBe(1 / 3);
	const max = Number.MAX_VALUE;
	expect(preview([max, max]).profiles[0]?.mean).toBe(max);
	expect(preview([max, -max]).profiles[0]?.mean).toBe(0);
});
it("rounds once after nested cancellation, including subnormal ties", () => {
	const max = Number.MAX_VALUE;
	const tiny = Number.MIN_VALUE;
	const values = [1e308, 1e292, 1, -1e292, -1e308];
	expect(preview(values).profiles[0]?.mean).toBe(0.2);
	expect(preview(values.reverse()).profiles[0]?.mean).toBe(0.2);
	expect(preview([max, -max, 2 * tiny]).profiles[0]?.mean).toBe(tiny);
	expect(preview([tiny, 0]).profiles[0]?.mean).toBe(0);
	expect(preview([-3 * tiny, 0]).profiles[0]?.mean).toBe(-2 * tiny);
	expect(preview([1, 1 + Number.EPSILON]).profiles[0]?.mean).toBe(1);
});
