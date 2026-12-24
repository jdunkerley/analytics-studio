import {
	createStudioSession,
	type Step,
	StructuredGraph,
	type StudioSession,
	sourceSession,
	structuredSession,
} from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { bikeEngine } from "@/test/bike-fixture";
import { ensoDouble } from "@/test/enso-double";
import { StepEdit } from "./step-edit";
import { useStudio } from "./studio";

/** A field to edit: two values that the project accepts, how a card shows them, and one
 * that it refuses. */
interface Edit {
	readonly field: "name" | "expression";
	readonly card: string;
	readonly values: readonly [string, string];
	readonly reads: readonly [string, string];
	readonly refused: string;
}
const rename = (card: string, refused: string): Edit => ({
	field: "name",
	card,
	values: ["first", "second"],
	reads: ["first", "second"],
	refused,
});
async function enso() {
	vi.resetModules();
	vi.stubEnv("STUDIO_LOCAL", "1");
	const server = ensoDouble({
		source: "trips = table\nrest = trips.drop 2",
	});
	vi.stubGlobal("fetch", server.fetch);
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const { providers } = await import("@/projects");
	const { openEnsoSession } = await import("@/enso-session");
	if (!providers.enso) throw Error("Missing local provider");
	const session = createStudioSession(await openEnsoSession(providers.enso));
	onTestFinished(async () => {
		session.close();
		await server.stop();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
	return { session, server, confirm };
}
function bike() {
	const { engine, hold } = bikeEngine();
	const session = createStudioSession(sourceSession(engine));
	return { session, hold };
}
async function structured() {
	const graph = StructuredGraph.create("structured");
	const session = createStudioSession(structuredSession(graph));
	for (const [revision, name] of ["table", "other"].entries())
		await session.commit({
			graphId: "structured",
			baseRevision: revision,
			commands: [{ kind: "create", operationId: "table", name, values: [] }],
		});
	return { session };
}
type Open = () =>
	| { readonly session: StudioSession }
	| Promise<{ readonly session: StudioSession }>;
const sums = ["stations", "busy"].map((t) => `sum(${t}, column="Trips")`) as [
	string,
	string,
];
const ensoName = rename("trips", "rest");
const ensoExpression: Edit = {
	field: "expression",
	card: "rest",
	values: ["trips.drop 1", "trips.drop 3"],
	// The wire shows the receiver.
	reads: ["drop 1", "drop 3"],
	refused: "trips.drop no_such_name",
};
// Each project behind its real adapter. Structured has no expressions.
const cases: [string, Open, Edit][] = [
	["Bike", bike, rename("minimum", "busy")],
	[
		"Bike",
		bike,
		{
			field: "expression",
			card: "total",
			values: sums,
			reads: sums,
			refused: 'sum(nothing, column="Trips")',
		},
	],
	["Structured", structured, rename("table", "other")],
	["Enso", enso, ensoName],
	["Enso", enso, ensoExpression],
];

function Card({
	session,
	id,
	field,
}: {
	session: StudioSession;
	id: string;
	field: "name" | "expression";
}) {
	const { graph, document } = useStudio(session);
	const step = document?.steps.find((s) => s.id === id);
	const node = graph.nodes.find((n) => n.id === id);
	if (!node) return null;
	return (
		<>
			{field === "name" ? (
				<StepEdit field={field} step={node} session={session} />
			) : (
				<StepEdit field={field} step={step as Step} session={session} />
			)}
			<button type="button">Elsewhere</button>
		</>
	);
}
function show(
	{ session }: { readonly session: StudioSession },
	{ card, field }: Edit,
) {
	const commit = vi.spyOn(session, "commit");
	const id = session.read().graph.nodes.find((n) => n.name === card)?.id ?? "";
	render(<Card session={session} id={id} field={field} />);
	const trigger = () =>
		screen.getByRole("button", { name: /^(Rename|Change expression for) / });
	act(() => trigger().click());
	const input = () => screen.getByRole<HTMLInputElement>("textbox");
	return {
		commit,
		trigger,
		input,
		type: (value: string) => fireEvent.change(input(), { target: { value } }),
		enter: () =>
			act(async () => {
				input().form?.requestSubmit();
			}),
		/** Leave for a control that takes the focus, as a menu does. */
		leave: () => act(async () => screen.getByText("Elsewhere").focus()),
	};
}

for (const [project, open, edit] of cases) {
	const { values, reads, refused } = edit;
	const name = `${project} ${edit.field}`;
	it(`${name}: commits a change on Enter and when the field is left`, async () => {
		const { commit, type, enter, leave, trigger } = show(await open(), edit);
		type(values[0]);
		await enter();
		await waitFor(() => expect(trigger().textContent).toBe(reads[0]));
		act(() => trigger().click());
		type(values[1]);
		await leave();
		await waitFor(() => expect(trigger().textContent).toBe(reads[1]));
		expect(commit).toHaveBeenCalledTimes(2);
	});
	it(`${name}: closes without sending anything when nothing changed`, async () => {
		const shown = show(await open(), edit);
		const { commit, input, type, enter, leave, trigger } = shown;
		await leave();
		expect(screen.queryByRole("textbox")).toBeNull();
		act(() => trigger().click());
		type("other");
		type(input().defaultValue);
		await enter();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(commit).not.toHaveBeenCalled();
	});
	it(`${name}: sends a refused value again on Enter or once edited, never on blur`, async () => {
		const shown = show(await open(), edit);
		const { commit, input, type, enter, leave, trigger } = shown;
		type(refused);
		await leave();
		await screen.findByRole("alert");
		// The user has moved on, so the refusal does not call them back in the next frame.
		await act(async () => {
			await new Promise(requestAnimationFrame);
		});
		expect(document.activeElement).toBe(screen.getByText("Elsewhere"));
		expect(input().value).toBe(refused);
		expect(commit).toHaveBeenCalledTimes(1);
		act(() => input().focus());
		await leave();
		expect(commit).toHaveBeenCalledTimes(1);
		expect(screen.getByRole("alert")).toBeTruthy();
		await enter();
		await waitFor(() => expect(commit).toHaveBeenCalledTimes(2));
		await screen.findByRole("alert");
		type(values[0]);
		act(() => input().focus());
		await leave();
		await waitFor(() => expect(trigger().textContent).toBe(reads[0]));
	});
	it(`${name}: reports an empty field once and then lets the user leave`, async () => {
		const { commit, input, type, leave } = show(await open(), edit);
		const reported = vi.fn();
		input().addEventListener("invalid", reported);
		type("");
		await leave();
		expect(reported).toHaveBeenCalledTimes(1);
		act(() => input().focus());
		await leave();
		expect(reported).toHaveBeenCalledTimes(1);
		expect(commit).not.toHaveBeenCalled();
	});
}
for (const edit of [ensoName, ensoExpression]) {
	const { field, values, refused } = edit;
	it(`${field}: asks for consent when the field is left, and keeps the text if it is declined`, async () => {
		const project = await enso();
		project.confirm.mockReturnValue(false);
		const { input, type, leave } = show(project, edit);
		type(values[0]);
		await leave();
		expect((await screen.findByRole("alert")).textContent).toBe(
			"Execution cancelled.",
		);
		expect(input().value).toBe(values[0]);
		act(() => input().focus());
		await leave();
		expect(project.confirm).toHaveBeenCalledOnce();
		expect(project.server.sent("commit")).toEqual([]);
	});
	it(`${field}: says that an edit without an answer may have been saved, and keeps saying it`, async () => {
		const project = await enso();
		const { input, type, enter } = show(project, edit);
		project.server.disconnect();
		type(values[0]);
		await enter();
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toMatch(/reopen .* may have been saved/);
		expect(input().value).toBe(values[0]);
		await enter();
		expect(screen.getByRole("alert").textContent).toMatch(
			/may have been saved/,
		);
		expect(project.server.sent("commit")).toHaveLength(1);
	});
	it(`${field}: replaces an old refusal once the connection is lost`, async () => {
		const project = await enso();
		const { type, enter } = show(project, edit);
		type(refused);
		await enter();
		await screen.findByRole("alert");
		const { session, server } = project;
		server.disconnect();
		await act(async () => {
			const { graphId, revision } = session.read().graph;
			await session.commit({
				graphId,
				baseRevision: revision,
				commands: [{ kind: "rename", nodeId: "node-1", name: "lost" }],
			});
		});
		await enter();
		expect(screen.getByRole("alert").textContent).toBe(
			"Editing unavailable. Reopen the project.",
		);
	});
}
it("retries in place after a failed evaluation, which moves the revision on", async () => {
	const project = bike();
	const { type, enter, trigger } = show(project, rename("minimum", "busy"));
	const { fail } = project.hold();
	type("limit");
	await enter();
	await act(async () => fail());
	expect(screen.getByRole("alert").textContent).toBe("Query failed.");
	await enter();
	await waitFor(() => expect(trigger().textContent).toBe("limit"));
});
