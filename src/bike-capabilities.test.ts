import { expect, it } from "vitest";
import { bikeCapabilities } from "./bike-capabilities";
import { bikeSnapshot } from "./test/bike-fixture";

it("offers every Bike action and explains when no component is left to add", () => {
	const actions = {
		code: "draft",
		execution: true,
		history: true,
		append: true,
		configure: true,
		rename: true,
		setExpression: true,
		connect: true,
		insert: true,
		bypass: true,
		delete: true,
	};
	expect(bikeCapabilities(bikeSnapshot(""), true)).toEqual({
		...actions,
		createSource: true,
	});
	const full = [
		'stations = sample("Bike trips")',
		"minimum = 200",
		"higher = 300",
		'busy = stations.filter(column="Trips", at_least=minimum)',
		'total = sum(busy, column="Trips")',
		'all = sum(stations, column="Trips")',
	].join("\n");
	expect(bikeCapabilities(bikeSnapshot(full), true)).toEqual({
		...actions,
		createSource: { unavailable: "No more compatible operations" },
	});
});
it("ignores steps that need numbers when the table has none", () => {
	const source = 'stations = sample("Bike trips")\nminimum = 200\nhigher = 300';
	expect(bikeCapabilities(bikeSnapshot(source), true).createSource).toBe(true);
	const unavailable = "Sum and Filter require a numeric Trips column.";
	expect(bikeCapabilities(bikeSnapshot(source), false)).toMatchObject({
		createSource: { unavailable: "No more compatible operations" },
		append: { unavailable },
		insert: { unavailable },
	});
});
