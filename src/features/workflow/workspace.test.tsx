import { StructuredGraph } from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { StrictMode, useContext, useLayoutEffect } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import { ActiveProvider, LeaveGuard } from "@/features/shell/shell";
import type { Project, Provider } from "@/projects";
import { ensoProvider, type StudioProvider } from "@/studio-providers";
import { ensoDouble } from "@/test/enso-double";
import { openBike } from "@/test/real-sessions";
import { viewSession } from "@/test/remote-session";
import { entries, renderStudio } from "@/test/studio";
import { Workspace } from "./workspace";

const snapshot = (source: string) => ({ source, logs: [], steps: [] });
async function open(lastConfirmed?: Provider["lastConfirmed"]) {
	const readWorkflow = vi.fn().mockRejectedValue(Error("Could not open."));
	const project = { readWorkflow, close: vi.fn() } as unknown as Project;
	const connect = () => project;
	const label = "Enso tables";
	await renderStudio([ensoProvider({ label, connect, lastConfirmed })]);
	return readWorkflow;
}

it("shows the last saved Code after a failed reopen without running it", async () => {
	const readWorkflow = await open(() => snapshot("main =\n    mine = 42"));
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Could not open.",
	);
	const code = screen.getByRole("region", { name: "Last saved Code" });
	expect(code.textContent).toContain("mine = 42");
	expect(code.textContent).toContain("before you retry or reload");
	expect(readWorkflow).toHaveBeenCalledOnce();
});

it("releases a project whose cards cannot be shown, so that Retry can open it", async () => {
	const released: string[] = [];
	// The reply of a server is not checked. This card has arguments but no list of inputs.
	const card = { id: "a", name: "a", outputs: [], parameters: {} };
	const project = {
		readWorkflow: async () => snapshot(""),
		snapshot: () => snapshot(""),
		readGraph: () => ({
			graphId: "g",
			revision: 1,
			capabilities: { execution: true, history: true },
			nodes: [card],
		}),
		// Only a session that was made follows its project. The adapter alone would close the
		// project and nothing else.
		subscribe: () => () => released.push("session left"),
		discovery: {},
		close: () => released.push("project closed"),
	} as unknown as Project;
	const connect = vi.fn(() => project);
	await renderStudio([ensoProvider({ label: "Enso tables", connect })]);
	await screen.findByRole("alert");
	expect(released).toEqual(["session left", "project closed"]);
	const retry = screen.getByRole("button", { name: "Retry" });
	await act(async () => fireEvent.click(retry));
	expect(connect).toHaveBeenCalledTimes(2);
	expect(released).toHaveLength(4);
});
it("shows no recovery Code when the project has never opened", async () => {
	await open(() => undefined);
	await screen.findByRole("alert");
	expect(screen.queryByRole("region", { name: "Last saved Code" })).toBeNull();
});
it("says that DuckDB did not start, and opens Bike on Retry", async () => {
	const { session } = openBike();
	const start = vi.fn().mockRejectedValueOnce(Error("No worker."));
	start.mockResolvedValue(session);
	const { bike } = entries(start);
	await renderStudio([bike]);
	expect(screen.getByRole("alert").textContent).toContain(
		"Could not start DuckDB.",
	);
	const retry = screen.getByRole("button", { name: "Retry" });
	await act(async () => fireEvent.click(retry));
	expect(screen.getByRole("article", { name: "total" })).toBeTruthy();
	expect(screen.queryByRole("alert")).toBeNull();
});
it("opens a project once, when it is first chosen, and keeps it if it stays", async () => {
	const openEntry = (label: string, stays: boolean) => {
		const session = viewSession(snapshot(""));
		const close = vi.spyOn(session, "close");
		return { label, stays, open: vi.fn(async () => session), close };
	};
	const first = openEntry("First", true);
	const kept = openEntry("Kept", true);
	const closing = openEntry("Closing", false);
	const { choose, unmount } = await renderStudio([first, kept, closing]);
	expect(kept.open).not.toHaveBeenCalled();
	for (const entry of [kept, closing, first, kept, closing, first])
		await choose(entry);
	expect(first.open).toHaveBeenCalledOnce();
	expect(kept.open).toHaveBeenCalledOnce();
	expect(closing.open).toHaveBeenCalledTimes(2);
	expect(closing.close).toHaveBeenCalledTimes(2);
	expect(first.close).not.toHaveBeenCalled();
	unmount();
	expect(first.close).toHaveBeenCalledOnce();
	expect(kept.close).toHaveBeenCalledOnce();
});
it("starts every project with Code closed, and keeps it as the user leaves it", async () => {
	const { session } = openBike();
	const { original, bike } = entries(async () => session);
	const { choose } = await renderStudio([original, bike]);
	const code = () => screen.getByRole("button", { name: "Code" });
	const shown = () => code().getAttribute("aria-expanded");
	expect(shown()).toBe("false");
	await choose(bike);
	expect(shown()).toBe("false");
	fireEvent.click(code());
	await choose(original);
	expect(shown()).toBe("false");
	await choose(bike);
	expect(shown()).toBe("true");
});
it("opens one session and closes it, also under StrictMode, which mounts twice", async () => {
	const session = viewSession(snapshot(""));
	const close = vi.spyOn(session, "close");
	const provider = { label: "Test", open: vi.fn(async () => session) };
	const { unmount } = render(
		<StrictMode>
			<ActiveProvider.Provider value={provider}>
				<Workspace />
			</ActiveProvider.Provider>
		</StrictMode>,
	);
	await act(async () => {});
	expect(provider.open).toHaveBeenCalledOnce();
	expect(close).not.toHaveBeenCalled();
	unmount();
	expect(close).toHaveBeenCalledOnce();
});
it("closes a project that opens after the user has left it", async () => {
	const session = viewSession(snapshot(""));
	const close = vi.spyOn(session, "close");
	const { passed, open } = gate();
	const slow = { label: "Slow", open: () => passed.then(() => session) };
	const { original } = entries();
	const { choose } = await renderStudio([original, slow]);
	await choose(slow);
	expect(screen.getByRole("status").textContent).toBe("Opening Slow…");
	await choose(original);
	expect(close).not.toHaveBeenCalled();
	open();
	await settle();
	expect(close).toHaveBeenCalledOnce();
});
it("says what an entry is without knowing which one it is", async () => {
	const { original, structured } = entries();
	const session = viewSession(snapshot(""));
	const other = {
		label: "Other",
		note: "Something",
		open: async () => session,
	};
	const { choose } = await renderStudio([original, structured, other]);
	const header = screen.getByRole("banner");
	const name = () => header.querySelector(".project-name")?.textContent;
	expect(name()).toBe("Bike trips");
	expect(screen.getByText("Read-only")).toBeTruthy();
	expect(screen.getByText("Read-only workflow")).toBeTruthy();
	await choose(structured);
	expect(name()).toBe("Structured graph");
	expect(screen.queryByText(/^Read-only/)).toBeNull();
	await choose(other);
	expect(screen.getByText("Something")).toBeTruthy();
});
const historyButtons = () =>
	Array.from(
		document.querySelectorAll<HTMLButtonElement>("[data-history]"),
		(b) => b.dataset.history + (b.disabled ? " off" : ""),
	);
it("keeps the undo history of Bike and Structured, and shows only the current one", async () => {
	onTestFinished(() => localStorage.clear());
	const { session } = openBike();
	const { original, bike, structured } = entries(async () => session);
	const { choose } = await renderStudio([original, bike, structured]);
	expect(historyButtons()).toEqual([]);
	await choose(bike);
	expect(historyButtons()).toEqual(["undo off", "redo off"]);
	fireEvent.click(screen.getByRole("button", { name: "Rename minimum" }));
	const name = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(name, { target: { value: "limit" } });
	await act(async () => name.form?.requestSubmit());
	expect(historyButtons()).toEqual(["undo", "redo off"]);
	await choose(structured);
	expect(historyButtons()).toEqual(["undo off", "redo off"]);
	await chooseComponent("Add source", "num", /^Number/);
	expect(historyButtons()).toEqual(["undo", "redo off"]);
	await choose(original);
	expect(historyButtons()).toEqual([]);
	expect(screen.getByText("Read-only workflow")).toBeTruthy();
	const undo = () =>
		act(async () =>
			fireEvent.click(screen.getByRole("button", { name: "Undo" })),
		);
	await choose(bike);
	await undo();
	expect(screen.getByRole("article", { name: "minimum" })).toBeTruthy();
	await choose(structured);
	expect(screen.getByRole("article", { name: "number" })).toBeTruthy();
	await undo();
	expect(screen.queryByRole("article", { name: "number" })).toBeNull();
});
// jsdom has no layout. CodeMirror measures text ranges during animation frames.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});
type Server = ReturnType<typeof ensoDouble>;
/** Enso tables over the test double, in a workspace that can switch away from it. */
async function openTables(left?: (server: Server) => void) {
	vi.resetModules();
	vi.stubEnv("STUDIO_LOCAL", "1");
	const server = ensoDouble({ source: "trips = table" });
	vi.stubGlobal("fetch", server.fetch);
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	onTestFinished(async () => {
		await server.stop();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
	const { providers } = await import("@/projects");
	if (!providers.enso) throw Error("Missing local provider");
	const tables = ensoProvider(providers.enso);
	const guard: { current: (() => boolean) | null } = { current: null };
	const view = (provider?: StudioProvider) => (
		<LeaveGuard.Provider value={guard}>
			<ActiveProvider.Provider value={provider}>
				<Workspace />
				<After then={() => left?.(server)} />
			</ActiveProvider.Provider>
		</LeaveGuard.Provider>
	);
	const { rerender } = render(view(tables));
	await screen.findByRole("article", { name: "trips" });
	return {
		server,
		confirm,
		guard,
		leave: () => rerender(view()),
		enter: () => rerender(view(tables)),
	};
}
it("closes an Enso project on leaving, also while it is still opening", async () => {
	const { server, leave, enter } = await openTables();
	leave();
	await waitFor(() => expect(server.sent("close")).toHaveLength(1));
	// Leave again as soon as the project has been asked for.
	enter();
	await waitFor(() => expect(server.sent("open")).toHaveLength(2));
	leave();
	await waitFor(() => expect(server.sent("close")).toHaveLength(2));
	enter();
	expect(await screen.findByRole("article", { name: "trips" })).toBeTruthy();
	await act(async () => leave());
});
/** Runs once React has removed or updated everything before it on the page, and before
 * the browser can deliver anything else. */
function After({ then }: { then: () => void }) {
	const active = useContext(ActiveProvider);
	useLayoutEffect(() => {
		void active;
		return then;
	}, [active, then]);
	return null;
}
it("has closed an Enso project by the time its canvas is gone", async () => {
	const closed: number[] = [];
	const { server, leave } = await openTables((server) => {
		closed.push(server.sent("close").length);
	});
	closed.length = 0;
	leave();
	expect(closed).toEqual([1]);
	expect(server.sent("close")).toHaveLength(1);
});
it("has closed Bike by the time its canvas is gone", async () => {
	const { session, engine } = openBike();
	const close = vi.spyOn(engine, "close");
	const closed: number[] = [];
	const { bike } = entries(async () => session);
	const { unmount } = render(
		<ActiveProvider.Provider value={bike}>
			<Workspace />
			<After then={() => closed.push(close.mock.calls.length)} />
		</ActiveProvider.Provider>,
	);
	await screen.findByRole("article", { name: "total" });
	closed.length = 0;
	unmount();
	expect(closed).toEqual([1]);
});
it("asks the user to reopen a project that the server has moved on", async () => {
	const { server, leave } = await openTables();
	fireEvent.click(screen.getByRole("button", { name: "Rename trips" }));
	const input = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(input, { target: { value: "rides" } });
	server.conflict();
	await act(async () => input.form?.requestSubmit());
	// The banner follows the session, and the field its answer, which comes later.
	await waitFor(() =>
		expect(
			screen.getAllByText(/Connection lost./).map((r) => r.textContent),
		).toEqual([
			expect.stringContaining("Results are stale"),
			"Connection lost. Switch projects and reopen Enso tables from File.",
		]),
	);
	expect(input.value).toBe("rides");
	expect(input.closest<HTMLElement>(".canvas")?.dataset.stale).toBe("true");
	await act(async () => leave());
});
/** Hold back what discovery answers until the result is called. */
function gate() {
	let open = () => {};
	const passed = new Promise<void>((resolve) => {
		open = resolve;
	});
	return { passed, open };
}
const settle = () =>
	act(async () => {
		for (let i = 0; i < 50; i++) await undefined;
	});
/** Choose a component. jsdom does not implement native dialogs. */
async function chooseComponent(trigger: string, search: string, name: RegExp) {
	const { showModal, close } = HTMLDialogElement.prototype;
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
		fireEvent(this, new Event("close"));
	};
	onTestFinished(() => {
		Object.assign(HTMLDialogElement.prototype, { showModal, close });
	});
	fireEvent.click(screen.getByRole("button", { name: trigger }));
	const field = await screen.findByRole("searchbox");
	fireEvent.change(field, { target: { value: search } });
	const [choice] = await screen.findAllByRole("button", { name });
	if (!choice) throw Error("Missing component");
	await act(async () => fireEvent.click(choice));
}
it.each([
	"while an open form holds it",
	"while its choices are still on the way",
])("never runs a queued call on leaving an Enso project %s", async (when) => {
	const held = when.includes("form");
	vi.useFakeTimers({
		toFake: ["setTimeout", "clearTimeout"],
		shouldAdvanceTime: true,
	});
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { server, confirm, guard, leave } = await openTables();
	await chooseComponent("Add step from trips", "zip", /^zip .*from trips/);
	const right = await screen.findByRole("combobox", { name: "right" });
	// New suggestions queue a complete call until its choices are refreshed.
	const { passed, open } = gate();
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		if (url.endsWith("/discover")) await passed;
		return server.fetch(url, init);
	});
	server.refresh();
	await act(() => vi.advanceTimersByTimeAsync(5000));
	fireEvent.change(right, { target: { value: "trips" } });
	if (held) {
		fireEvent.click(screen.getByRole("button", { name: "Rename trips" }));
		open();
	}
	await settle();
	expect(screen.getByRole("article", { name: "zip" })).toBeTruthy();
	expect(server.sent("commit")).toEqual([]);
	expect(guard.current?.()).toBe(true);
	expect(confirm.mock.calls).toEqual([
		[expect.stringContaining("Discard the unsaved card edit")],
	]);
	leave();
	open();
	await settle();
	expect(server.sent("close")).toHaveLength(1);
	expect(server.sent("commit")).toEqual([]);
	expect(confirm).toHaveBeenCalledOnce();
});
it("never runs a queued call on leaving a Structured project", async () => {
	const answer = StructuredGraph.prototype.discover;
	const commit = vi.spyOn(StructuredGraph.prototype, "commitGraphEdit");
	const discover = vi.spyOn(StructuredGraph.prototype, "discover");
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	onTestFinished(() => {
		for (const spy of [commit, discover, confirm]) spy.mockRestore();
		localStorage.clear();
	});
	const { original, structured } = entries();
	const { choose } = await renderStudio([original, structured]);
	await choose(structured);
	await chooseComponent("Add source", "tab", /^Table/);
	const rename = (name: string) =>
		screen.findByRole("button", { name: "Rename " + name });
	await rename("table");
	// A new call that was refused waits on the canvas.
	commit.mockResolvedValueOnce({ status: "rejected", message: "Not now." });
	await chooseComponent("Add source", "num", /^Number/);
	await screen.findByText("Not now.");
	// Another edit moves the graph on, and queues the call until its choices arrive.
	const { passed, open } = gate();
	discover.mockImplementation(function (this: StructuredGraph, request) {
		return passed.then(() => answer.call(this, request)) as never;
	});
	fireEvent.click(await rename("table"));
	const name = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(name, { target: { value: "stations" } });
	await act(async () => name.form?.requestSubmit());
	const value = screen.getByRole("spinbutton", { name: "value" });
	fireEvent.change(value, { target: { value: "5" } });
	fireEvent.blur(value);
	fireEvent.click(await rename("stations"));
	open();
	await settle();
	expect(screen.getByRole("article", { name: "number" })).toBeTruthy();
	const { length } = commit.mock.calls;
	expect(length).toBe(3);
	await choose(original);
	await settle();
	expect(commit).toHaveBeenCalledTimes(length);
	expect(confirm).toHaveBeenCalledOnce();
	await choose(structured);
	expect(await rename("stations")).toBeTruthy();
	expect(screen.queryByRole("article", { name: "number" })).toBeNull();
});
