import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ActiveProvider } from "@/features/shell/shell";
import type { Project, Provider } from "@/projects";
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

it("shows the last confirmed Code after a failed reopen without running it", async () => {
	const readWorkflow = open(() => snapshot("main =\n    mine = 42"));
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Could not open.",
	);
	const code = screen.getByRole("region", { name: "Last confirmed Code" });
	expect(code.textContent).toContain("mine = 42");
	expect(code.textContent).toContain("before you retry or reload");
	expect(readWorkflow).toHaveBeenCalledOnce();
});

it("shows no recovery Code when the project has never opened", async () => {
	open(() => undefined);
	await screen.findByRole("alert");
	expect(
		screen.queryByRole("region", { name: "Last confirmed Code" }),
	).toBeNull();
});
