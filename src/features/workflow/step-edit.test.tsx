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

interface Project {
	readonly session: StudioSession;
	/** A card to rename, and a name that the project refuses. */
	readonly card: string;
	readonly taken: string;
}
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
	return { session, card: "trips", taken: "rest", server, confirm };
}
function bike() {
	const { engine, hold } = bikeEngine();
	const session = createStudioSession(sourceSession(engine));
	return { session, card: "minimum", taken: "busy", hold };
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
	return { session, card: "table", taken: "other" };
}
const projects: [string, () => Project | Promise<Project>][] = [
	["Bike", bike],
	["Structured", structured],
	["Enso", enso],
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
	{ session, card }: Project,
	field: "name" | "expression" = "name",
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

for (const [name, open] of projects) {
	it(`${name}: commits a changed name on Enter and when the field is left`, async () => {
		const project = await open();
		const { commit, type, enter, leave, trigger } = show(project);
		type("first");
		await enter();
		await waitFor(() => expect(trigger().textContent).toBe("first"));
		act(() => trigger().click());
		type("second");
		await leave();
		await waitFor(() => expect(trigger().textContent).toBe("second"));
		expect(commit).toHaveBeenCalledTimes(2);
	});
	it(`${name}: closes without sending anything when the name is unchanged`, async () => {
		const { commit, input, type, enter, leave, trigger } = show(await open());
		await leave();
		expect(screen.queryByRole("textbox")).toBeNull();
		act(() => trigger().click());
		type("other name");
		type(input().defaultValue);
		await enter();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(commit).not.toHaveBeenCalled();
	});
	it(`${name}: sends a refused name again on Enter or once edited, never on blur`, async () => {
		const project = await open();
		const { commit, input, type, enter, leave, trigger } = show(project);
		type(project.taken);
		await leave();
		await screen.findByRole("alert");
		// The user has moved on, so the refusal does not call them back in the next frame.
		await act(async () => {
			await new Promise(requestAnimationFrame);
		});
		expect(document.activeElement).toBe(screen.getByText("Elsewhere"));
		expect(input().value).toBe(project.taken);
		expect(commit).toHaveBeenCalledTimes(1);
		act(() => input().focus());
		await leave();
		expect(commit).toHaveBeenCalledTimes(1);
		expect(screen.getByRole("alert")).toBeTruthy();
		await enter();
		await waitFor(() => expect(commit).toHaveBeenCalledTimes(2));
		await screen.findByRole("alert");
		type("free");
		act(() => input().focus());
		await leave();
		await waitFor(() => expect(trigger().textContent).toBe("free"));
	});
	it(`${name}: reports an empty name once and then lets the user leave`, async () => {
		const { commit, input, type, leave } = show(await open());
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
it("commits a changed expression when the field is left", async () => {
	const project = { ...(await enso()), card: "rest" };
	const { type, leave, trigger } = show(project, "expression");
	type("trips.drop 1");
	await leave();
	await waitFor(() => expect(trigger().textContent).toBe("drop 1"));
});
it("asks for consent when a field is left, and keeps the text if it is declined", async () => {
	const project = await enso();
	project.confirm.mockReturnValue(false);
	const { input, type, leave } = show(project);
	type("orders");
	await leave();
	expect((await screen.findByRole("alert")).textContent).toBe(
		"Execution cancelled.",
	);
	expect(input().value).toBe("orders");
	act(() => input().focus());
	await leave();
	expect(project.confirm).toHaveBeenCalledOnce();
	expect(project.server.sent("commit")).toEqual([]);
});
it("says that an edit without an answer may have been saved, and keeps saying it", async () => {
	const project = await enso();
	const { input, type, enter } = show(project);
	project.server.disconnect();
	type("orders");
	await enter();
	const alert = await screen.findByRole("alert");
	expect(alert.textContent).toMatch(/reopen .* may have been saved/);
	expect(input().value).toBe("orders");
	await enter();
	expect(screen.getByRole("alert").textContent).toMatch(/may have been saved/);
	expect(project.server.sent("commit")).toHaveLength(1);
});
it("retries in place after a failed evaluation, which moves the revision on", async () => {
	const project = bike();
	const { type, enter, trigger } = show(project);
	const { fail } = project.hold();
	type("limit");
	await enter();
	await act(async () => fail());
	expect(screen.getByRole("alert").textContent).toBe("Query failed.");
	await enter();
	await waitFor(() => expect(trigger().textContent).toBe("limit"));
});
