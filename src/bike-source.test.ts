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
it("rewires only the threshold token and rejects incompatible inputs", () => {
	const two = `${source.replace("busy =", "high = 300\nbusy =")} # minimum`;
	const edit = { id: "busy", name: "busy" };
	const next = patchBikeSource(two, {
		...edit,
		reconnect: { argument: "at_least", stepId: "alternate" },
	});
	expect(next).toBe(two.replace("at_least=minimum", "at_least=high"));
	expect(parseBikeSource(next).minimum).toBe(300);
	const reconnect = { argument: "at_least", literal: "00160" };
	expect(patchBikeSource(next, { ...edit, reconnect })).toBe(
		two.replace("at_least=minimum", "at_least=00160"),
	);
	expect(() =>
		patchBikeSource(two, {
			...edit,
			reconnect: { ...reconnect, argument: "table" },
		}),
	).toThrow();
	expect(() =>
		patchBikeSource(two, { ...edit, name: "newName", reconnect }),
	).toThrow();
	expect(() =>
		patchBikeSource(two, { ...edit, value: "2", reconnect }),
	).toThrow();
	expect(() => parseBikeSource(`${source}\nlater = 300`)).toThrow(
		/before the filter/,
	);
	expect(() =>
		parseBikeSource(two.replace("busy =", "third = 99\nbusy =")),
	).toThrow(/two numbers/);
	for (const stepId of ["stations", "busy", "total", "missing"])
		expect(() =>
			patchBikeSource(two, {
				...edit,
				reconnect: { argument: "at_least", stepId },
			}),
		).toThrow();
	expect(() =>
		parseBikeSource(two.replace("at_least=minimum", "at_least=stations")),
	).toThrow();
});
it("renames and edits a connected second number without changing the first", () => {
	const before = source
		.replace("busy =", "high = 300\nbusy =")
		.replace("at_least=minimum", "at_least=high");
	const after = patchBikeSource(before, {
		id: "alternate",
		name: "cutoff",
		value: "160",
	});
	expect(after).toBe(
		before
			.replace("high = 300", "cutoff = 160")
			.replace("at_least=high", "at_least=cutoff"),
	);
	expect(parseBikeSource(after).minimum).toBe(160);
});
it("requires the sample operations in dependency order", () => {
	const lines = source.split("\n");
	expect(parseBikeSource(lines.slice(0, -1).join("\n")).steps).toHaveLength(3);
	expect(() => parseBikeSource(`${source}\nminimum = 1`)).toThrow(/Line 5/);
	expect(() => parseBikeSource(lines.reverse().join("\n"))).toThrow(/Line 1/);
});
it("splits just the second sum and preserves other declarations and comments", () => {
	const raw = [
		'busy = sample("Bike trips")',
		'  a = sum(busy, column="Trips") # first',
		'  b = sum(busy, column="Trips") # second',
	].join("\r\n");
	const insert = { kind: "insert", argument: "table", value: "0200" } as const;
	const result = patchBikeSource(raw, {
		name: "b",
		id: "secondTotal",
		stream: insert,
	});
	expect(result).toBe(
		raw.replace(
			"  b = sum(busy,",
			'busy2 = busy.filter(column="Trips", at_least=0200)\r\n  b = sum(busy2,',
		),
	);
	const remove = { kind: "remove", replacement: "stations" } as const;
	expect(
		patchBikeSource(result, { id: "busy", name: "busy2", stream: remove }),
	).toBe(raw);
	expect(() =>
		patchBikeSource(result, {
			id: "busy",
			name: "busy2",
			stream: { ...remove, replacement: "total" },
		}),
	).toThrow(/replacement/);
	expect(() =>
		patchBikeSource(raw, { id: "stations", name: "busy", stream: remove }),
	).toThrow(/replacement/);
	expect(() =>
		patchBikeSource(raw, {
			id: "total",
			name: "a",
			stream: { ...insert, value: "-3" },
		}),
	).toThrow();
	expect(() =>
		parseBikeSource(raw + '\nc = sum(busy, column="Trips")'),
	).toThrow();
});
it("replaces every consumer when removing a shared filter", () => {
	const shared = source + '\nextra = sum(busy, column="Trips")';
	const result = patchBikeSource(shared, {
		name: "busy",
		id: "busy",
		stream: { kind: "remove", replacement: "stations" },
	});
	expect(result.match(/sum\(stations,/g)).toHaveLength(2);
	expect(result).not.toContain("busy");
});
it.each(["", "# keep"])(
	"preserves whitespace after removing a filter with trailing Unicode space and %s",
	(comment) => {
		const prefix = 'stations = sample("Bike trips")\r\n';
		const suffix = '\r\n  total = sum(busy, column="Trips")';
		const filter =
			'  busy = stations.filter(column="Trips", at_least=200)\u00a0';
		expect(
			patchBikeSource(prefix + filter + comment + "\r\n" + suffix, {
				name: "busy",
				id: "busy",
				stream: { kind: "remove", replacement: "stations" },
			}),
		).toBe(
			prefix +
				(comment ? "  # keep\r\n" : "") +
				suffix.replace("busy", "stations"),
		);
	},
);
