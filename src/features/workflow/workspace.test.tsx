import { act, render, screen, waitFor } from "@testing-library/react";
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
it("closes an Enso project on leaving, also while it is still opening", async () => {
	vi.resetModules();
	vi.stubEnv("STUDIO_LOCAL", "1");
	const server = ensoDouble({ source: "trips = table" });
	vi.stubGlobal("fetch", server.fetch);
	onTestFinished(async () => {
		await server.stop();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
	const { providers } = await import("@/projects");
	const view = (provider?: Provider) => (
		<ActiveProvider.Provider value={provider}>
			<Workspace
				editable={false}
				original={original}
				client={{ readWorkflow: async () => original }}
			/>
		</ActiveProvider.Provider>
	);
	const original = snapshot("");
	const { rerender } = render(view(providers.enso));
	await screen.findByRole("article", { name: "trips" });
	rerender(view());
	await waitFor(() => expect(server.sent("close")).toHaveLength(1));
	// Leave again as soon as the project has been asked for.
	rerender(view(providers.enso));
	await waitFor(() => expect(server.sent("open")).toHaveLength(2));
	rerender(view());
	await waitFor(() => expect(server.sent("close")).toHaveLength(2));
	rerender(view(providers.enso));
	expect(await screen.findByRole("article", { name: "trips" })).toBeTruthy();
	await act(async () => rerender(view()));
});
