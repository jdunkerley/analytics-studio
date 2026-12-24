import type {
	ComponentDescriptor,
	DiscoveryResult,
	EditResult,
	GraphEdit,
} from "@analytics-studio/sdk";
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import type { RemotePicker } from "./add-step";
import { useCalls } from "./calls";
import { callAdapter } from "./graph-edit";

const take: ComponentDescriptor = {
	key: "take",
	label: "Take",
	name: "take",
	category: "Rows",
	aliases: [],
	result: "Table",
	arguments: [{ label: "count", choices: [] }],
	defaults: [""],
};
/** Mount the hook as the canvas does, with props that the test replaces. */
function mount() {
	const discover = vi.fn(
		async (): Promise<DiscoveryResult> => ({
			kind: "components",
			components: [take],
		}),
	);
	const edits: GraphEdit[] = [];
	let answer!: (result: EditResult) => void;
	let remote: RemotePicker = {
		graph: {
			graphId: "g",
			revision: 0,
			nodes: [],
			capabilities: { source: true, execution: true, history: true },
		},
		discovery: { discover },
		writer: {
			previewGraphEdit: () => ({
				status: "ready",
				description: "Add",
				affected: [],
			}),
			commitGraphEdit(edit) {
				edits.push(edit);
				return new Promise((resolve) => {
					answer = resolve;
				});
			},
		},
	};
	const hook = renderHook(
		(r: RemotePicker) =>
			useCalls([], callAdapter(undefined, r), false, () => {}),
		{ initialProps: remote, wrapper: StrictMode },
	);
	return {
		discover,
		edits,
		calls: () => hook.result.current,
		unmount: hook.unmount,
		start: () =>
			act(() =>
				hook.result.current.start({
					...take,
					id: "take",
					component: take,
					validate: () => undefined,
				}),
			),
		fill(index: number, value: string) {
			const draft = hook.result.current.drafts[index];
			if (!draft) throw Error("Missing draft.");
			act(() => hook.result.current.change(draft, 0, value));
		},
		/** Render with the graph at another revision, or with new metadata. */
		async move(revision: number) {
			remote = { ...remote, graph: { ...remote.graph, revision } };
			await act(async () => hook.rerender(remote));
		},
		/** Confirm the edit, and only then render its graph. */
		land: () =>
			act(async () => {
				const revision = remote.graph.revision + 1;
				answer({
					status: "committed",
					revision,
					description: "Add",
					affected: ["new"],
				});
				// React renders nothing until this function ends.
				for (let i = 0; i < 20; i++) await undefined;
				remote = { ...remote, graph: { ...remote.graph, revision } };
				hook.rerender(remote);
			}),
	};
}

it("refreshes a waiting call under StrictMode, which connects twice", async () => {
	const { start, move, discover, calls } = mount();
	start();
	await move(1);
	expect(discover).toHaveBeenCalledOnce();
	expect(calls().drafts).toMatchObject([{ revision: 1, stale: false }]);
});
it("runs a queued call against the revision that the canvas shows by then", async () => {
	const { start, fill, move, land, edits, discover } = mount();
	start();
	start();
	// New metadata queues both. The first one runs as soon as they are refreshed.
	let load!: (result: DiscoveryResult) => void;
	discover.mockReturnValue(
		new Promise((resolve) => {
			load = resolve;
		}),
	);
	await move(0);
	fill(0, "1");
	fill(1, "2");
	expect(edits).toEqual([]);
	await act(async () => load({ kind: "components", components: [take] }));
	expect(edits.map((e) => e.baseRevision)).toEqual([0]);
	// The reply is known before the canvas renders the graph that came with it.
	await land();
	expect(edits.map((e) => e.baseRevision)).toEqual([0, 1]);
});
it("stops asking for components once the canvas is gone", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { start, move, discover, unmount } = mount();
	discover.mockResolvedValue({
		kind: "unavailable",
		message: "Loading.",
		retryable: true,
	});
	start();
	await move(1);
	const { length } = discover.mock.calls;
	unmount();
	await vi.advanceTimersByTimeAsync(5000);
	expect(discover).toHaveBeenCalledTimes(length);
});
