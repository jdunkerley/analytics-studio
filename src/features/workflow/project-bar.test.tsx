import type { SessionFiles, StudioSession } from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, onTestFinished } from "vitest";
import { bikeFiles, type OpenBike } from "@/bike-files";
import { stubDialogs, stubLocks } from "@/test/canvas";
import { openBike } from "@/test/real-sessions";
import { entries, renderStudio } from "@/test/studio";

// jsdom has no layout, which CodeMirror measures.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});

const key = "studio.current";
beforeEach(() => {
	stubDialogs();
	stubLocks();
	onTestFinished(() => localStorage.clear());
});
/** Bike with its real files and no DuckDB. */
const start: OpenBike = async (
	table = bikeInput(),
	source,
	external = false,
) => {
	const { session } = openBike(source);
	const code = () => session.read().document?.source ?? "";
	const files = bikeFiles(code, { table, external }, start);
	return Object.assign(session, { files });
};
const files = (session: StudioSession) => session.files as SessionFiles;
const sample = 'stations = sample("Bike trips")';
const input = 'stations = input("Stations")';
/** The text of a project with this Code. */
const saved = async (source: string, external = false) =>
	files(await start(undefined, source, external)).serialize();
const stored = () => localStorage.getItem(key);
const code = () => JSON.parse(stored() ?? "{}").source;

async function open() {
	const sessions: StudioSession[] = [];
	const { original, bike } = entries(async () => {
		const session = await start();
		sessions.push(session);
		return session;
	});
	const { choose } = await renderStudio([original, bike]);
	await choose(bike);
	const [session] = sessions;
	if (!session) throw Error("Expected a session.");
	return { session, choose, original, bike };
}
const press = (name: string) =>
	act(async () => fireEvent.click(screen.getByRole("button", { name })));
const card = (name: string) => screen.queryByRole("article", { name });

it("saves each confirmed edit and nothing before the first", async () => {
	const { session } = await open();
	expect(stored()).toBeNull();
	await act(async () => {
		session.source?.change(sample);
		await session.source?.submit();
	});
	expect(code()).toBe(sample);
	await act(async () => session.source?.change("broken"));
	expect(code()).toBe(sample);
	expect(
		screen.getByRole<HTMLButtonElement>("button", { name: "Export project" })
			.disabled,
	).toBe(true);
});
it("never overwrites what another tab has saved since", async () => {
	const { session } = await open();
	localStorage.setItem(key, "newer work");
	await act(async () => {
		session.source?.change(sample);
		await session.source?.submit();
	});
	expect(stored()).toBe("newer work");
	expect(screen.getByRole("alert").textContent).toContain(
		"Project changed in another tab.",
	);
	expect(
		window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
	).toBe(false);
});
it("opens the project that this browser saved, and closes the sample", async () => {
	localStorage.setItem(key, await saved(sample));
	const { session } = await open();
	expect(session.read().connection).toBe("closed");
	expect(card("stations")).toBeTruthy();
	expect(card("total")).toBeNull();
	// It is the text that is stored already, so nothing has to be written.
	expect(code()).toBe(sample);
});
it("asks for the data that a saved project leaves out, once it is on show", async () => {
	localStorage.setItem(key, await saved(input, true));
	const { choose, original, bike } = await open();
	expect(screen.getByRole("dialog").textContent).toContain(
		"Missing input · Stations",
	);
	const advice = screen.getByText(/Use Open Project to reconnect Stations/);
	expect(advice.closest("[hidden]")).toBeNull();
	expect(screen.queryByRole("region", { name: "Workflow" })).toBeNull();
	await choose(original);
	expect(advice.closest("[hidden]")).not.toBeNull();
	await choose(bike);
	expect(JSON.parse(stored() ?? "").source).toBe(input);
});
it.each([
	["leaves its data out", input, true],
	["cannot be read", undefined, false],
])(
	"offers a new project beside a saved one that %s only if there can be one",
	async (_, source, external) => {
		const text = source ? await saved(source, external) : "{";
		for (const creates of [true, false]) {
			localStorage.setItem(key, text);
			const { bike } = entries(async () => {
				const session = await start();
				const { create, ...rest } = files(session);
				return Object.assign(session, {
					files: creates ? { ...rest, create } : rest,
				});
			});
			const { unmount } = await renderStudio([bike]);
			const advice = screen.getByText(/Open (Project|another project)/, {
				selector: "p.text-muted",
			}).textContent;
			expect(advice).toContain(source ? "reconnect Stations" : "Could not");
			expect(/start a new/.test(advice ?? "")).toBe(creates);
			expect(advice).toMatch(/\.$/);
			unmount();
		}
	},
);
it("keeps a saved project that it cannot read", async () => {
	localStorage.setItem(key, "{");
	await open();
	expect(screen.getByText(/Could not restore the local project/)).toBeTruthy();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(stored()).toBe("{");
});
it("replaces the project, saves the new one at once and closes the old one", async () => {
	const { session } = await open();
	expect(card("total")).toBeTruthy();
	await press("New Project");
	await press("Start empty");
	expect(session.read().connection).toBe("closed");
	expect(card("total")).toBeNull();
	expect(screen.getByText("Start a workflow")).toBeTruthy();
	expect(code()).toBe("");
});
it("names Code in the dialog if that is what is unfinished", async () => {
	const { session } = await open();
	await press("Open Project");
	// The dialog takes the focus, which can end the composition of text in Code.
	await act(async () => {
		session.source?.change("minimum = ");
		await session.source?.submit();
	});
	const { textContent } = screen.getByRole("dialog");
	expect(textContent).toContain(
		"Finish or discard unsaved changes in Code first.",
	);
	expect(textContent).not.toContain("card edit");
	expect(screen.queryByLabelText("Workflow file")).toBeNull();
	await act(async () => session.source?.discard());
	expect(screen.getByLabelText("Workflow file")).toBeTruthy();
});
it("names both if a card and Code are unfinished", async () => {
	const { session } = await open();
	const [card] = session.read().calls.cards;
	if (!card) throw Error("Expected a card with a value.");
	await act(async () => void (await session.calls.change(card.id, 0, "-1")));
	await press("Open Project");
	await act(async () => session.source?.change("minimum = "));
	expect(screen.getByRole("dialog").textContent).toContain(
		"Finish or discard the unsaved card edit and unsaved changes in Code first.",
	);
});
it("does not replace a project while a refused name is open", async () => {
	await open();
	await press("Rename minimum");
	const name = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(name, { target: { value: "busy" } });
	await act(async () => name.form?.requestSubmit());
	await press("New Project");
	expect(screen.getByRole("dialog").textContent).toContain(
		"Press Enter or Escape in the open field first.",
	);
});
