import type { DiscoveryResult, StudioSession } from "@analytics-studio/sdk";
import { act, fireEvent, screen } from "@testing-library/react";
import { useRef } from "react";
import { onTestFinished, vi } from "vitest";
import { useStudio } from "@/features/workflow/studio";
import { WorkflowCanvas } from "@/features/workflow/workflow-canvas";

/** The canvas as its hosts mount it. */
export function Canvas({
	session,
	onSelect,
}: {
	session: StudioSession;
	onSelect?: (id: string) => void;
}) {
	const { graph, document } = useStudio(session);
	const trigger = useRef<HTMLButtonElement>(null);
	return (
		<WorkflowCanvas
			session={session}
			onSelect={onSelect}
			addTrigger={trigger}
			nodes={graph.nodes.map((node) => {
				const source = document?.steps.find((s) => s.id === node.id);
				return {
					id: node.id,
					name: node.name,
					kind: source?.result.kind ?? "table",
					source,
					bindings:
						source?.bindings ??
						node.inputs.flatMap(({ id, binding }) =>
							binding.kind === "connection"
								? {
										argument: id,
										kind: "table" as const,
										stepId: binding.source.nodeId,
									}
								: [],
						),
					...(!source && { inputs: node.inputs }),
				};
			})}
		/>
	);
}
/** jsdom has no dialogs. Call this before each test that opens one. */
export function stubDialogs() {
	const { showModal, close } = HTMLDialogElement.prototype;
	const before = new WeakMap<HTMLDialogElement, Element | null>();
	Object.assign(HTMLDialogElement.prototype, {
		showModal(this: HTMLDialogElement) {
			before.set(this, document.activeElement);
			this.open = true;
			// Chrome focuses the first control that is there.
			this.querySelector<HTMLElement>("button,input")?.focus();
		},
		close(this: HTMLDialogElement) {
			if (!this.open) return;
			this.open = false;
			// The focus goes back at once, unless that control cannot take it any more.
			(document.activeElement as HTMLElement).blur();
			(before.get(this) as HTMLElement | null)?.focus();
			// The event arrives later, as its own task. An answer can overtake it.
			setTimeout(() => fireEvent(this, new Event("close")), 20);
		},
	});
	onTestFinished(() => {
		Object.assign(HTMLDialogElement.prototype, { showModal, close });
	});
}
/** jsdom has no locks. One page needs no more than this. */
export function stubLocks() {
	const locks = { request: async (_: string, run: () => void) => run() };
	Object.defineProperty(navigator, "locks", {
		value: locks,
		configurable: true,
	});
	onTestFinished(() => {
		Reflect.deleteProperty(navigator, "locks");
	});
}
export const button = (name: string | RegExp) =>
	screen.getByRole<HTMLButtonElement>("button", { name });
export const card = (name: string) => screen.getByRole("article", { name });
/** Let everything that is due happen, including events in their own task. */
export const settle = () =>
	act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
/** Hold back every answer of this session until the result is called. */
export function gate(session: StudioSession) {
	const answer = session.discover;
	let release!: (result?: DiscoveryResult) => void;
	const held = new Promise<DiscoveryResult | undefined>((resolve) => {
		release = resolve;
	});
	const discover = vi
		.spyOn(session, "discover")
		.mockImplementation(async (query) => (await held) ?? answer(query));
	return {
		queries: (kind: string) =>
			discover.mock.calls.filter(([q]) => q.context.kind === kind).length,
		release: (result?: DiscoveryResult) =>
			act(async () => {
				release(result);
				await new Promise((resolve) => setTimeout(resolve, 5));
			}),
	};
}
