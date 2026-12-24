import {
	type Row,
	tablePreview,
	type WorkflowClient,
	WorkflowSession,
} from "@analytics-studio/sdk";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { viewSession } from "@/test/remote-session";
import { Workflow } from "./workflow";

function adapter(values: (number | null)[]): WorkflowClient {
	return {
		async readWorkflow() {
			const rows: Row[] = values.map((value, i) => ({
				id: String(i),
				cells: [value],
			}));
			const result = tablePreview([{ id: "n", label: "Trips" }], rows);
			const total = values.reduce<number>((sum, n) => sum + (n ?? 0), 0);
			return {
				source: "data |> sum",
				logs: [],
				steps: [
					{ id: "data", name: "data", expression: "load", result },
					{
						id: "sum",
						name: "sum",
						expression: "sum",
						result: { kind: "scalar", value: total },
					},
				],
			};
		},
	};
}
it("shows 100 rows while the profile and sum cover 150", async () => {
	const user = userEvent.setup();
	const snapshot = await adapter(
		Array.from({ length: 150 }, (_, i) => i + 1),
	).readWorkflow();
	render(<Workflow session={viewSession(snapshot)} snapshot={snapshot} />);
	expect(screen.getByText("100 of 150 rows · Current")).toBeDefined();
	expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(
		101,
	);
	await user.click(screen.getByRole("button", { name: "Profile for data" }));
	expect(screen.getByText("All 150 rows · Current")).toBeDefined();
	expect(screen.getByText("75.5")).toBeDefined();
	expect(screen.getByText("11325")).toBeDefined();
	await user.click(screen.getByRole("button", { name: "Code" }));
	expect(screen.getByText(snapshot.source)).toBeDefined();
});
it("keeps missing cells distinct from zero", async () => {
	const snapshot = await adapter([0, null, 4]).readWorkflow();
	render(<Workflow session={viewSession(snapshot)} snapshot={snapshot} />);
	expect(screen.getByText("Missing")).toBeDefined();
	expect(screen.getByText("0")).toBeDefined();
});

it.each([
	"current",
	"missing",
	"stale",
	"different",
	"invalid",
	"disabled",
	"legacy",
	"multiple",
	"kind",
	"badCell",
	"badScalar",
])(
	"shares %s graph output handling across the card and inspector",
	async (mode) => {
		const snapshot = await adapter([5]).readWorkflow();
		const evaluate = vi.fn(async () => snapshot);
		const session = new WorkflowSession(snapshot, {
			graph: () => ({
				graphId: "g",
				capabilities: {
					source: true,
					history: true,
					execution: mode !== "disabled" && mode !== "legacy",
				},
				nodes: snapshot.steps.map((step) => ({
					id: step.id,
					name: step.name,
					inputs: [],
					outputs: [
						{ id: "out", type: step.result.kind },
						...(mode === "multiple" ? [{ id: "other", type: "scalar" }] : []),
					],
				})),
			}),
			results:
				mode === "legacy"
					? undefined
					: () =>
							mode === "missing"
								? []
								: [
										{
											output: {
												nodeId: mode === "badScalar" ? "sum" : "data",
												portId: mode === "invalid" ? "unknown" : "out",
											},
											preview:
												mode === "badScalar"
													? { kind: "scalar", value: {} as unknown as number }
													: mode === "kind"
														? { kind: "scalar", value: 42 }
														: tablePreview(
																[{ id: "n", label: "Updated" }],
																[
																	{
																		id: "1",
																		cells: [
																			mode === "badCell"
																				? ({} as unknown as number)
																				: 9876,
																		],
																	},
																],
															),
										},
									],
			evaluate,
			close() {},
		});
		if (mode === "stale" || mode === "different") {
			const batch = session.readResults();
			if (!batch) throw Error("Expected results");
			vi.spyOn(session, "readResults").mockReturnValue({
				...batch,
				...(mode === "stale" ? { revision: 1 } : { graphId: "other" }),
			});
		}
		render(
			<Workflow
				session={viewSession(snapshot)}
				snapshot={snapshot}
				editing={{ session, state: session.read() }}
			/>,
		);
		await userEvent
			.setup()
			.click(screen.getByRole("button", { name: "Inspector" }));
		const inspector = within(
			screen.getByRole("complementary", { name: "Inspector" }),
		);
		if (mode === "legacy") {
			expect(screen.getByRole("table")).toBeDefined();
			expect(inspector.getByText("Trips")).toBeDefined();
		} else if (mode === "current") {
			expect(screen.getByText("9876")).toBeDefined();
			expect(inspector.getByText("Updated")).toBeDefined();
		} else {
			expect(inspector.getByText("Result unavailable")).toBeDefined();
			expect(screen.queryByRole("table")).toBeNull();
			expect(screen.getAllByText("Result unavailable")).toHaveLength(3);
		}
		if (mode !== "legacy") expect(screen.queryByText("Trips")).toBeNull();
		expect(evaluate).not.toHaveBeenCalled();
	},
);
it("inspects results without edit history", async () => {
	const snapshot = await adapter([1, 2, 3, 4]).readWorkflow();
	render(<Workflow session={viewSession(snapshot)} snapshot={snapshot} />);
	await userEvent.click(screen.getByRole("button", { name: "Inspector" }));
	expect(
		screen.getByRole("complementary", { name: "Inspector" }).textContent,
	).toContain("4 rows");
	expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});
