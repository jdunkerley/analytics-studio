import type { StudioSession, WorkflowSnapshot } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { Shell } from "@/features/shell/shell";
import { Workspace } from "@/features/workflow/workspace";
import { type StudioProvider, studioProviders } from "@/studio-providers";

const empty: WorkflowSnapshot = { source: "", logs: [], steps: [] };
const readWorkflow = async () => empty;
/** The entries of the File menu, with this session for Bike. */
export function entries(openSession?: () => Promise<StudioSession>) {
	const list = studioProviders({ readWorkflow, openSession }, readWorkflow);
	const [original, bike, structured] = list;
	if (!original || !bike || !structured) throw Error("Expected three entries.");
	return { original, bike, structured };
}
/** Studio as a user has it, with its header and menus. The first entry is open. */
export async function renderStudio(
	providers: readonly StudioProvider[],
	after?: ReactNode,
) {
	const view = render(
		<Shell providers={providers}>
			<Workspace />
			{after}
		</Shell>,
	);
	await act(async () => {});
	return {
		...view,
		/** Choose an entry in File. jsdom finds it while the menu is closed too. */
		choose: ({ label }: StudioProvider) =>
			act(async () => {
				fireEvent.click(screen.getByRole("button", { name: label }));
			}),
	};
}
