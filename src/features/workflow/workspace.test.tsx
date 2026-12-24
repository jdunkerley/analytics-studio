import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { ActiveProvider } from "@/features/shell/shell";
import type { Project, Provider } from "@/projects";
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

it("shows no recovery Code when the project has never opened", async () => {
	open(() => undefined);
	await screen.findByRole("alert");
	expect(screen.queryByRole("region", { name: "Last saved Code" })).toBeNull();
});
// jsdom has no layout. CodeMirror measures text ranges during animation frames.
Object.assign(Range.prototype, {
	getClientRects: () => [],
	getBoundingClientRect: () => new DOMRect(),
});
/** Enso tables over the test double, in a workspace that can switch away from it. */
async function openTables() {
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
	const view = (provider?: Provider) => (
		<ActiveProvider.Provider value={provider}>
			<Workspace
				editable={false}
				original={original}
				client={{ readWorkflow: async () => original }}
			/>
		</ActiveProvider.Provider>
	);
	const { rerender } = render(view(providers.enso));
	await screen.findByRole("article", { name: "trips" });
	return {
		server,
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
it("asks the user to reopen a project that the server has moved on", async () => {
	const { server, leave } = await openTables();
	fireEvent.click(screen.getByRole("button", { name: "Rename trips" }));
	const input = screen.getByLabelText<HTMLInputElement>("Name");
	fireEvent.change(input, { target: { value: "rides" } });
	server.conflict();
	await act(async () => input.form?.requestSubmit());
	const reasons = await screen.findAllByText(/Connection lost./);
	expect(reasons.map((r) => r.textContent)).toEqual([
		expect.stringContaining("Results are stale"),
		"Connection lost. Switch projects and reopen Enso tables from File.",
	]);
	expect(input.value).toBe("rides");
	expect(input.closest<HTMLElement>(".canvas")?.dataset.stale).toBe("true");
	await act(async () => leave());
});
