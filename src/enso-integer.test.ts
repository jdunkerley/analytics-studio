import { expect, test } from "vitest";
import { ensoInteger } from "./enso-integer";

test("Enso accepts only safe whole numbers and their decimal spellings", () => {
	for (const n of [-2, 0, Number.MAX_SAFE_INTEGER]) {
		expect(ensoInteger(n)).toBe(n);
		expect(ensoInteger(String(n))).toBe(n);
	}
	for (const value of [
		"",
		"-",
		"1.0",
		"01",
		"2 #",
		"2\n",
		[],
		"9007199254740992",
		null,
		1.2,
	])
		expect(ensoInteger(value)).toBeUndefined();
});
