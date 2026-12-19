import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { parseBikeSource } from "./bike-source";

const source = evaluateBikeTrips(200).source;
it("retains the literal with CRLF, spacing, comments and blank lines", () => {
	const edited = source.replace(
		"minimum = 200",
		"# threshold\n\nminimum  =  0160  # inclusive",
	);
	expect(parseBikeSource(edited.replaceAll("\n", "\r\n"))).toBe("0160");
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
