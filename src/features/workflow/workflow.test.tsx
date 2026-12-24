import { exampleClient } from "@analytics-studio/sdk/example";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Workflow } from "@/features/workflow/workflow";
import { viewSession } from "@/test/remote-session";

it("folds one expression independently of its result and the source drawer", async () => {
	const user = userEvent.setup();
	const snapshot = await exampleClient.readWorkflow();
	render(<Workflow session={viewSession(snapshot)} snapshot={snapshot} />);
	const code = screen.getByRole("button", { name: "Expression for stations" });
	await user.click(code);
	expect(code.getAttribute("aria-expanded")).toBe("false");
	expect(screen.getByRole("table", { name: "stations" })).toBeDefined();
	await user.click(screen.getByRole("button", { name: "Result for stations" }));
	expect(screen.queryByRole("table")).toBeNull();
	expect(screen.getByText("855")).toBeDefined();
	await user.click(screen.getByRole("button", { name: "Code" }));
	expect(
		screen.getByText(
			(_, el) => el?.tagName === "PRE" && el.textContent === snapshot.source,
		).textContent,
	).toBe(snapshot.source);
	await user.click(screen.getByRole("button", { name: "Logs" }));
	expect(screen.getByText(/Loaded 4 sample/).textContent).toBe(
		snapshot.logs.join("\n"),
	);
	expect(code.getAttribute("aria-expanded")).toBe("false");
});
