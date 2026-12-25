import { StructuredGraph, WorkflowSession } from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useLayoutEffect } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import {
	ActiveProvider,
	LeaveGuard,
	StructuredExample,
} from "@/features/shell/shell";
import type { Project, Provider } from "@/projects";
import { bikeEngine } from "@/test/bike-fixture";
import { ensoDouble } from "@/test/enso-double";
import { Workspace } from "./workspace";

const snapshot = (source: string) => ({ source, logs: [], steps: [] });
function open(lastConfirmed?: Provider["lastConfirmed"]) {
	const readWorkflow = vi.fn().mockRejectedValue(Error("Could not open."));
	const project = { readWorkflow, close: vi.fn() } as unknown as Project;
	render(
		<ActiveProvider.Provider
			value={{ label: "Enso tables", connect: () => project, lastConfirmed }}
		>
			<Workspace
				editable={false}
				original={snapshot("")}
				client={{ readWorkflow: async () => snapshot("") }}
			/>
		</ActiveProvider.Provider>,
	);
	return readWorkflow;
}

it("shows the last saved Code after a failed reopen without running it", async () => {
	const readWorkflow = open(() => snapshot("main =\n    mine = 42"));
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Could not open.",
	);
	const code = screen.getByRole("region", { name: "Last saved Code" });
	expect(code.textContent).toContain("mine = 42");
	expect(code.textContent).toContain("before you retry or reload");
	expect(readWorkflow).toHaveBeenCalledOnce();
});

it("releases a project whose cards cannot be shown, so that Retry can open it", async () => {
	const close = vi.fn();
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
		subscribe: () => () => {},
		discovery: {},
		close,
	} as unknown as Project;
	render(
		<ActiveProvider.Provider
			value={{ label: "Enso tables", connect: () => project }}
		>
			<Workspace
				editable={false}
				original={snapshot("")}
				client={{ readWorkflow: async () => snapshot("") }}
			/>
		</ActiveProvider.Provider>,
	);
	await screen.findByRole("alert");
	expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
	expect(close).toHaveBeenCalledOnce();
});
it("shows no recovery Code when the project has never opened", async () => {
	open(() => undefined);
	await screen.findByRole("alert");
	expect(screen.queryByRole("region", { name: "Last saved Code" })).toBeNull();
});
it("closes a project that cannot be edited here and says so", async () => {
	const close = vi.fn();
	const evaluate = async () => snapshot("");
	const openSession = async () =>
		new WorkflowSession(snapshot(""), { evaluate, close });
	render(
		<Workspace
			editable
			original={snapshot("")}
			client={{ readWorkflow: async () => snapshot(""), openSession }}
		/>,
	);
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Could not open this project for editing.",
	);
	expect(close).toHaveBeenCalledOnce();
});
// jsdom has no layout. CodeMirror measures text ranges during animation frames.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});
type Server = ReturnType<typeof ensoDouble>;
const bikeOriginal = snapshot("");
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
	const original = snapshot("");
	const guard: { current: (() => boolean) | null } = { current: null };
	const view = (provider?: Provider) => (
		<LeaveGuard.Provider value={guard}>
			<ActiveProvider.Provider value={provider}>
				<Workspace
					editable={false}
					original={original}
					client={{ readWorkflow: async () => original }}
				/>
				<After value={provider} then={() => left?.(server)} />
			</ActiveProvider.Provider>
		</LeaveGuard.Provider>
	);
	const { rerender } = render(view(providers.enso));
	await screen.findByRole("article", { name: "trips" });
	return {
		server,
		confirm,
		guard,
		leave: () => rerender(view()),
		enter: () => rerender(view(providers.enso)),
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
function After({ value, then }: { value: unknown; then: () => void }) {
	useLayoutEffect(() => {
		void value;
		return then;
	}, [value, then]);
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
	const { engine, close } = bikeEngine();
	const closed: number[] = [];
	const { unmount } = render(
		<>
			<Workspace
				editable
				original={bikeOriginal}
				client={{
					readWorkflow: async () => bikeOriginal,
					openSession: async () => engine,
				}}
			/>
			<After value={engine} then={() => closed.push(close.mock.calls.length)} />
		</>,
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
async function choose(trigger: string, search: string, name: RegExp) {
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
	await choose("Add step from trips", "zip", /^zip .*from trips/);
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
	const guard: { current: (() => boolean) | null } = { current: null };
	const original = snapshot("");
	const view = (structured: boolean) => (
		<LeaveGuard.Provider value={guard}>
			<StructuredExample.Provider value={structured}>
				<Workspace
					editable={false}
					original={original}
					client={{ readWorkflow: async () => original }}
				/>
			</StructuredExample.Provider>
		</LeaveGuard.Provider>
	);
	const { rerender } = render(view(true));
	await choose("Add source", "tab", /^Table/);
	const rename = (name: string) =>
		screen.findByRole("button", { name: "Rename " + name });
	await rename("table");
	// A new call that was refused waits on the canvas.
	commit.mockResolvedValueOnce({ status: "rejected", message: "Not now." });
	await choose("Add source", "num", /^Number/);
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
	expect(guard.current?.()).toBe(true);
	rerender(view(false));
	await settle();
	expect(commit).toHaveBeenCalledTimes(length);
	expect(confirm).toHaveBeenCalledOnce();
	rerender(view(true));
	expect(await rename("stations")).toBeTruthy();
	expect(screen.queryByRole("article", { name: "number" })).toBeNull();
});
