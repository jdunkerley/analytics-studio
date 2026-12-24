import type {
	ComponentDescriptor,
	DiscoveryResult,
	EditResult,
	GraphEdit,
	StudioSession,
} from "@analytics-studio/sdk";
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, vi } from "vitest";
import { type Remote, useRemoteSession } from "@/test/remote-session";
import { useCalls } from "./calls";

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
	let remote: Remote = {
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
	let session!: StudioSession;
	const hook = renderHook(
		(r: Remote) => {
			session = useRemoteSession(r);
			return useCalls([], session, false, () => {});
		},
		{ initialProps: remote, wrapper: StrictMode },
	);
	/** Render with the graph at another revision, or with new metadata. */
	async function move(revision: number) {
		remote = { ...remote, graph: { ...remote.graph, revision } };
		await act(async () => hook.rerender(remote));
	}
	return {
		discover,
		edits,
		calls: () => hook.result.current,
		session: () => session,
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
		move,
		/** Confirm the edit. A session shows its graph before it answers. */
		async land() {
			const revision = remote.graph.revision + 1;
			await move(revision);
			await act(async () =>
				answer({
					status: "committed",
					revision,
					description: "Add",
					affected: ["new"],
				}),
			);
		},
	};
}

it("refreshes a waiting call under StrictMode, which connects twice", async () => {
	const { start, move, discover, calls } = mount();
	start();
	await move(1);
	expect(discover).toHaveBeenCalledOnce();
	expect(calls().drafts).toMatchObject([{ revision: 1, stale: false }]);
});
it("runs a queued call against the revision that the first one made", async () => {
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
	await land();
	expect(edits.map((e) => e.baseRevision)).toEqual([0, 1]);
});
it("ends its hold without running anything when the canvas goes", async () => {
	const { start, fill, move, edits, calls, discover, session, unmount } =
		mount();
	start();
	let load!: (result: DiscoveryResult) => void;
	discover.mockReturnValue(
		new Promise((resolve) => {
			load = resolve;
		}),
	);
	await move(0);
	fill(0, "1");
	act(() => calls().setEditingCondition("another card"));
	await act(async () => load({ kind: "components", components: [take] }));
	expect(edits).toEqual([]);
	unmount();
	expect(edits).toEqual([]);
	// The session can outlive the canvas, and nothing holds its calls any more.
	session().calls.hold()();
	expect(edits).toHaveLength(1);
});
