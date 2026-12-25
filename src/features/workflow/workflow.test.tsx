import type { GraphCommand } from "@analytics-studio/sdk";
import { exampleClient } from "@analytics-studio/sdk/example";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Workflow } from "@/features/workflow/workflow";
import { button, card } from "@/test/canvas";
import { openStructured } from "@/test/real-sessions";
import { viewSession } from "@/test/remote-session";
import { sessionCards } from "./cards";

it("folds one expression independently of its result and the source drawer", async () => {
	const user = userEvent.setup();
	const snapshot = await exampleClient.readWorkflow();
	render(<Workflow session={viewSession(snapshot)} />);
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

/** Two tables, a number, and a filter that takes one table and the number. */
async function showStructured() {
	const { session } = await openStructured();
	const send = (...commands: GraphCommand[]) => {
		const { graphId, revision } = session.read().graph;
		return session.commit({ graphId, baseRevision: revision, commands });
	};
	const [table, , limit] = session.read().graph.nodes;
	if (!table || !limit) throw Error("Expected cards.");
	const output = (nodeId: string) => ({ nodeId, portId: "result" });
	await send({
		kind: "create",
		operationId: "filter",
		name: "recent",
		producer: output(table.id),
		values: [""],
	});
	const [filter] = session.read().graph.nodes.slice(-1);
	await send({
		kind: "setInput",
		target: { nodeId: filter?.id ?? "", portId: "minimum" },
		binding: { kind: "connection", source: output(limit.id) },
	});
	render(<Workflow session={session} />);
	return session;
}
const inspector = () =>
	screen.getByRole("complementary", { name: "Inspector" });
it("shows the type and inputs of a card that has no expression, and says why there is no result", async () => {
	await showStructured();
	fireEvent.click(button("Inspector"));
	act(() => card("recent").focus());
	expect(inspector().textContent).toBe(
		[
			"recent",
			"Filter",
			"table · table",
			"minimum · limit",
			"This project has no results.",
		].join(""),
	);
	// The card shows this value as an argument and has no button for it.
	act(() => card("limit").focus());
	expect(inspector().textContent).toContain("Numbervalue · 1");
	act(() => card("other").focus());
	expect(inspector().textContent).toBe(
		"otherTableThis project has no results.",
	);
});
it("says that a source is missing if a connection names a step that is not there", async () => {
	const { session } = await openStructured();
	const state = session.read();
	const [table] = state.graph.nodes;
	const gone = { nodeId: "gone", portId: "result" };
	const graph = {
		...state.graph,
		nodes: [
			{
				id: "join",
				name: "join",
				label: "Join",
				inputs: [
					{
						id: "right",
						type: "table",
						role: "secondary" as const,
						required: false,
						binding: { kind: "connection" as const, source: gone },
					},
				],
				outputs: table?.outputs ?? [],
			},
		],
	};
	const broken = { ...state, graph };
	render(<Workflow session={{ ...session, read: () => broken }} />);
	fireEvent.click(button("Inspector"));
	expect(inspector().textContent).toContain("right · Missing");
	const input = button("right · Missing");
	expect(input.dataset.missing).toBe("true");
	// There is no step for a wire to come from.
	expect(input.querySelector("[data-source]")).toBeNull();
});
it("draws a graph without a document as its own host did", async () => {
	const session = await showStructured();
	expect(button("minimum · limit").dataset.missing).toBe("false");
	expect(screen.queryByRole("button", { name: "value · 1" })).toBeNull();
	expect(card("recent").dataset.kind).toBe("table");
	expect(card("limit").dataset.kind).toBe("scalar");
	expect(card("recent").querySelectorAll("[data-receiver]")).toHaveLength(2);
	expect(card("recent").querySelector(".step-heading")?.textContent).toContain(
		"Filter",
	);
	const { nodes } = session.read().graph;
	expect(sessionCards(session.read()).map((c) => c.id)).toEqual(
		nodes.map((n) => n.id),
	);
});
it("offers no drawer to a project without Code or anything to run", async () => {
	await showStructured();
	for (const name of ["Code", "Logs"])
		expect(screen.queryByRole("button", { name })).toBeNull();
	expect(screen.queryByRole("status")).toBeNull();
	expect(document.querySelector(".work-drawer")).toBeNull();
});
