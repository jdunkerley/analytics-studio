import type { SessionCore, Step, StudioSession } from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { openBike, openEnso, openStructured } from "@/test/real-sessions";
import { CardArguments } from "./arguments";
import { Calls, useCalls } from "./calls";
import { StepEdit } from "./step-edit";
import { useStudio } from "./studio";

interface Opened {
	readonly core: SessionCore;
	readonly session: StudioSession;
}
type Open = () => Opened | Promise<Opened>;
type Field = "name" | "expression" | "argument";
// Each project behind its real adapter. Structured has no expressions.
const cases: [string, Open, Field, string, string][] = [
	["Bike", openBike, "name", "minimum", "limit"],
	["Bike", openBike, "expression", "total", 'sum(stations, column="Trips")'],
	["Bike", openBike, "argument", "minimum", "230"],
	["Structured", openStructured, "name", "table", "stations"],
	["Structured", openStructured, "argument", "limit", "2"],
	["Enso", openEnso, "name", "trips", "orders"],
	["Enso", openEnso, "expression", "rest", "trips.drop 1"],
	["Enso", openEnso, "argument", "rest", "1"],
];
function Card({
	session,
	id,
	field,
}: {
	session: StudioSession;
	id: string;
	field: Field;
}) {
	const { graph, document } = useStudio(session);
	const calls = useCalls([], session, false, () => {});
	const step = document?.steps.find((s) => s.id === id);
	const node = graph.nodes.find((n) => n.id === id);
	return (
		<Calls.Provider value={calls}>
			{field === "argument" ? (
				<CardArguments id={id} />
			) : field === "name" ? (
				node && <StepEdit field={field} step={node} session={session} />
			) : (
				<StepEdit field={field} step={step as Step} session={session} />
			)}
			<button type="button">Elsewhere</button>
		</Calls.Provider>
	);
}
/** The whole window loses the focus and gets it back. The browser keeps the field as the
 * active element, and tells it that it lost the focus and has it again. */
async function switchWindow(field: HTMLElement) {
	const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
	onTestFinished(() => focused.mockRestore());
	await act(async () => fireEvent.blur(field));
	focused.mockReturnValue(true);
	await act(async () => fireEvent.focus(field));
}

for (const [project, open, field, name, value] of cases)
	it(`${project} ${field}: stays open through a window switch, then commits once`, async () => {
		const { core, session } = await open();
		const confirm = vi.spyOn(window, "confirm").mockClear();
		onTestFinished(() => confirm.mockRestore());
		const commit = vi.spyOn(core, "commit");
		const { nodes, revision } = session.read().graph;
		const id = nodes.find((n) => n.name === name)?.id ?? "";
		render(<Card session={session} id={id} field={field} />);
		if (field !== "argument")
			act(() =>
				screen
					.getByRole("button", { name: /^(Rename|Change expression for) / })
					.click(),
			);
		const input = screen.getByRole<HTMLInputElement>(
			field === "argument" && project !== "Enso" ? "spinbutton" : "textbox",
		);
		act(() => input.focus());
		fireEvent.change(input, { target: { value } });
		for (let i = 0; i < 2; i++) await switchWindow(input);
		expect(commit).not.toHaveBeenCalled();
		expect(confirm).not.toHaveBeenCalled();
		expect(session.read().pending).toBeUndefined();
		expect(input.isConnected).toBe(true);
		expect(document.activeElement).toBe(input);
		expect(input.disabled).toBe(false);
		expect(input.value).toBe(value);
		await act(async () => screen.getByText("Elsewhere").focus());
		await waitFor(() =>
			expect(session.read().graph.revision).not.toBe(revision),
		);
		expect(commit).toHaveBeenCalledOnce();
	});
