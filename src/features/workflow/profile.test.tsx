import {
	type Row,
	tablePreview,
	type WorkflowClient,
} from "@analytics-studio/sdk";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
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
	render(<Workflow snapshot={snapshot} />);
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
	render(<Workflow snapshot={await adapter([0, null, 4]).readWorkflow()} />);
	expect(screen.getByText("Missing")).toBeDefined();
	expect(screen.getByText("0")).toBeDefined();
});
