import { evaluateBikeTrips } from "@analytics-studio/sdk/example";
import { expect, it } from "vitest";
import { planBikeConnection } from "./bike-connection";
import { bindings } from "./bike-project";
import { parseBikeSource } from "./bike-source";

it("checks both sides of a move and preserves comments and CRLF", () => {
	const source = [
		'stations = sample("Bike trips")',
		'early = sum(stations, column="Trips")',
		"minimum = 200",
		'busy = stations.filter(column="Trips", at_least=minimum)',
		'later = sum(busy, column="Trips") # busy',
	].join("\r\n");
	const example = evaluateBikeTrips(200);
	const steps = parseBikeSource(source).steps.map((step) => ({
		...step,
		result: example.steps.find(
			(s) => s.id === (step.id === "secondTotal" ? "total" : step.id),
		)?.result ?? { kind: "scalar" as const, value: 0 },
		bindings: bindings(step.references).map((b, i) => ({
			...b,
			offset: (step.references[i]?.from ?? 0) - step.range.from,
		})),
	}));
	const snapshot = { ...example, source, steps };
	const to = { stepId: "secondTotal", argument: "table" };
	const from = { stepId: "total", argument: "table" };
	expect(() =>
		planBikeConnection(snapshot, {
			producer: "total",
			to: { stepId: "busy", argument: "at_least" },
		}),
	).toThrow(/number declaration/);
	expect(() =>
		planBikeConnection(snapshot, { producer: "stations", to: from }),
	).toThrow(/already connected/);
	expect(() =>
		planBikeConnection(snapshot, { producer: "minimum", to }),
	).toThrow(/Choose a table/);
	expect(() =>
		planBikeConnection(snapshot, { producer: "stations", from, to }),
	).toThrow(/scope/);
	expect(() =>
		planBikeConnection(snapshot, { producer: "busy", to: from }),
	).toThrow(/scope/);
	expect(
		planBikeConnection(snapshot, { producer: "stations", to }).source,
	).toBe(source.replace("sum(busy", "sum(stations"));
});
