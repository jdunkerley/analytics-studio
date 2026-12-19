import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { parseBikeSource, patchBikeSource } from "./bike-source";

const source = evaluateBikeTrips(200).source;
it("patches bound tokens without rewriting comments, spacing or strings", () => {
	const before = source
		.replace("minimum = 200", "  minimum  =  0200  # minimum stays")
		.replaceAll("\n", "\r\n");
	const renamed = patchBikeSource(before, { id: "minimum", name: "Trips" });
	expect(renamed).toBe(
		before
			.replace("minimum  =", "Trips  =")
			.replace("at_least=minimum", "at_least=Trips"),
	);
	expect(
		patchBikeSource(renamed, { id: "minimum", name: "cutoff", value: "300" }),
	).toBe(
		before
			.replace("minimum  =  0200", "cutoff  =  300")
			.replace("at_least=minimum", "at_least=cutoff"),
	);
	for (const { expression, range } of parseBikeSource(renamed).steps)
		expect(renamed.slice(range.from, range.to)).toBe(expression);
});
it("retains the literal with CRLF, spacing, comments and blank lines", () => {
	const edited = source.replace(
		"minimum = 200",
		"# threshold\n\nminimum  =  0160  # inclusive",
	);
	expect(
		parseBikeSource(edited.replaceAll("\n", "\r\n")).steps[1]?.expression,
	).toBe("0160");
});
it.each(["9007199254740993", "-1", "1.5", "200; SELECT 1", "1e2", ""])(
	"rejects invalid minimum %s on its own line",
	(value) => {
		expect(() => parseBikeSource(source.replace("200", value))).toThrow(
			/Line 2/,
		);
	},
);
it("requires exactly the four ordered declarations", () => {
	const lines = source.split("\n");
	expect(() => parseBikeSource(lines.slice(0, -1).join("\n"))).toThrow(
		/Missing/,
	);
	expect(() => parseBikeSource(`${source}\nminimum = 1`)).toThrow(/Line 5/);
	expect(() => parseBikeSource(lines.reverse().join("\n"))).toThrow(/Line 1/);
});
