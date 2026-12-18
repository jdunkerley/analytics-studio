import { describe, expect, it } from "vitest";
import { evaluateBikeTrips, exampleClient } from "./example";
import { controlledClient } from "./testing";

describe("bike trips reference workflow", () => {
	const river = { id: "river", cells: ["Riverside", 384] };
	const market = { id: "market", cells: ["Market Street", 212] };
	const park = { id: "park", cells: ["South Park", 161] };
	const hill = { id: "hill", cells: ["Hill Road", 98] };

	it.each([
		[200, [river, market], 596],
		[212, [river, market], 596],
		[160, [river, market, park], 757],
		[300, [river], 384],
		[500, [], 0],
	] as const)(
		"filters at or above %i and leaves the stations table unchanged",
		(minimum, expectedRows, total) => {
			const result = evaluateBikeTrips(minimum);
			expect(result.steps).toHaveLength(4);
			const [stations, threshold, busy, sum] = result.steps;
			expect(stations?.result).toMatchObject({
				kind: "table",
				rows: [river, market, park, hill],
			});
			expect(threshold?.result).toEqual({ kind: "scalar", value: minimum });
			expect(busy?.result).toMatchObject({
				kind: "table",
				rows: expectedRows,
			});
			expect(sum?.result).toEqual({ kind: "scalar", value: total });
			expect(result.source.split("\n")).toEqual([
				'stations = sample("Bike trips")',
				`minimum = ${minimum}`,
				'busy = stations.filter(column="Trips", at_least=minimum)',
				'total = sum(busy, column="Trips")',
			]);
		},
	);

	it("isolates preview cells from other steps and future reads", async () => {
		const { steps } = evaluateBikeTrips(200);
		const busy = steps[2]?.result;
		if (busy?.kind !== "table" || !busy.rows[0])
			throw new Error("Expected a matching station");
		// Simulate a JavaScript consumer mutating a readonly preview.
		Reflect.set(busy.rows[0].cells, 1, 1);
		expect(steps[0]?.result).toMatchObject({
			rows: [river, market, park, hill],
		});
		expect(evaluateBikeTrips(200).steps[3]?.result).toEqual({
			kind: "scalar",
			value: 596,
		});
		expect((await exampleClient.readWorkflow()).steps[1]?.result).toEqual({
			kind: "scalar",
			value: 855,
		});
	});

	it("rejects a non-finite threshold", () => {
		expect(() => evaluateBikeTrips(Number.NaN)).toThrow(RangeError);
	});

	// This checks delivery only. The session will decide which replies to accept.
	it("can deliver a superseded answer after a newer one without timers", async () => {
		const { client, requests } = controlledClient();
		const seen: unknown[] = [];
		const read = () =>
			client
				.readWorkflow()
				.then((snapshot) => seen.push(snapshot.steps.at(-1)?.result));
		const old = read();
		const current = read();
		expect(requests).toHaveLength(2);
		requests[1]?.(evaluateBikeTrips(160));
		await current;
		expect(seen).toEqual([{ kind: "scalar", value: 757 }]);
		requests[0]?.(evaluateBikeTrips(200));
		await old;
		expect(seen).toEqual([
			{ kind: "scalar", value: 757 },
			{ kind: "scalar", value: 596 },
		]);
	});
});
