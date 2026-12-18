import type { WorkflowClient } from "./index";

export const exampleClient: WorkflowClient = {
	async readWorkflow() {
		const rows = [
			{ id: "river", cells: ["Riverside", 384] },
			{ id: "market", cells: ["Market Street", 212] },
			{ id: "park", cells: ["South Park", 161] },
			{ id: "hill", cells: ["Hill Road", 98] },
		] as const;
		const steps = [
			{
				id: "stations",
				name: "stations",
				expression: 'sample("Bike trips")',
				result: {
					kind: "table",
					columns: [
						{ id: "station", label: "Station" },
						{ id: "trips", label: "Trips" },
					],
					rows,
				},
			},
			{
				id: "total",
				name: "trips",
				expression: 'sum(stations, column="Trips")',
				result: {
					kind: "scalar",
					value: rows.reduce((count, row) => count + row.cells[1], 0),
				},
			},
		] as const;

		return {
			steps,
			source: steps
				.map((step) => `${step.name} = ${step.expression}`)
				.join("\n"),
			logs: [
				`Loaded ${rows.length} sample stations.`,
				"Summed trips across all stations.",
			],
		};
	},
};
