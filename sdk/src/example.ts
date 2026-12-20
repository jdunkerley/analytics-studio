import type { WorkflowClient, WorkflowSnapshot } from "./index";
import { tablePreview } from "./table";

const rows = [
	{ id: "river", cells: ["Riverside", 384] },
	{ id: "market", cells: ["Market Street", 212] },
	{ id: "park", cells: ["South Park", 161] },
	{ id: "hill", cells: ["Hill Road", 98] },
] as const;

export const stationDefinition = {
	id: "stations",
	name: "stations",
	expression: 'sample("Bike trips")',
};
export const exampleClient: WorkflowClient = {
	async readWorkflow() {
		const steps = [
			{
				...stationDefinition,
				result: table(rows),
			},
			{
				id: "total",
				name: "trips",
				expression: 'sum(stations, column="Trips")',
				bindings: [
					{ argument: "table", kind: "table", stepId: "stations", offset: 4 },
				],
				result: {
					kind: "scalar",
					value: sumTrips(rows),
				},
			},
		] as const;

		return {
			steps,
			source: sourceFor(steps),
			logs: [
				`Loaded ${rows.length} sample stations.`,
				"Summed trips across all stations.",
			],
		};
	},
};

/** Fixed four-step reference for the IDE experiments. No user code runs here. */
export function evaluateBikeTrips(minimum: number): WorkflowSnapshot {
	if (!Number.isFinite(minimum))
		throw new RangeError("Expected a finite minimum");
	const filtered = rows.filter((row) => row.cells[1] >= minimum);
	const steps = [
		{
			...stationDefinition,
			result: table(rows),
		},
		{
			id: "minimum",
			name: "minimum",
			expression: String(minimum),
			result: { kind: "scalar", value: minimum },
		},
		{
			id: "busy",
			name: "busy",
			expression: 'stations.filter(column="Trips", at_least=minimum)',
			result: table(filtered),
		},
		{
			id: "total",
			name: "total",
			expression: 'sum(busy, column="Trips")',
			result: { kind: "scalar", value: sumTrips(filtered) },
		},
	] as const;
	return { steps, source: sourceFor(steps), logs: [] };
}

type Station = (typeof rows)[number];

export function bikeInput(): {
	columns: readonly import("./table").Column[];
	rows: readonly import("./table").Row[];
} {
	return {
		columns: [
			{ id: "station", label: "Station" },
			{ id: "trips", label: "Trips" },
		],
		rows: rows.map(({ id, cells }) => ({ id, cells: [...cells] })),
	};
}
function table(data: readonly Station[]) {
	return tablePreview(bikeInput().columns, data);
}
function sumTrips(data: readonly Station[]) {
	return data.reduce((count, row) => count + row.cells[1], 0);
}

function sourceFor(steps: WorkflowSnapshot["steps"]) {
	return steps.map((step) => `${step.name} = ${step.expression}`).join("\n");
}
