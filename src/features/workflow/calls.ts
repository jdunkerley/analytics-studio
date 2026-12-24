import {
	type CallDraft as Call,
	type CallChoice as Choice,
	IncompleteCalls,
	singleOutput,
} from "@analytics-studio/sdk";
import {
	createContext,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { CanvasBackend } from "./canvas-backend";
import type { CallAdapter } from "./graph-edit";
import type { CanvasNode } from "./workflow-canvas";

const idleUpdates = { read: () => "", subscribe: () => () => {} };
/** Subscribe the canvas to its incomplete calls. The rules are in the SDK. */
export function useCalls(
	confirmed: readonly CanvasNode[],
	adapter: CallAdapter,
	locked: boolean,
	focus: (id: string) => void,
) {
	const { graph, writer, discovery } = adapter;
	const updates = discovery?.controlUpdates ?? idleUpdates;
	const watch = useMemo(
		() => ({
			subscribe: updates.subscribe.bind(updates),
			read: updates.read.bind(updates),
		}),
		[updates],
	);
	const controlVersion = useSyncExternalStore(watch.subscribe, watch.read);
	const [{ backend, session }] = useState(() => {
		const backend = new CanvasBackend(adapter, focus);
		return { backend, session: new IncompleteCalls(backend) };
	});
	const {
		cards: list,
		drafts,
		removed,
		created,
		pending: pendingId,
	} = useSyncExternalStore(session.subscribe, session.read);
	const [editingCondition, setEditingCondition] = useState<string>();
	const [inlineEdits, trackInline] = useState(0);
	const [wirePending, setWirePending] = useState(false);
	const pending = pendingId !== undefined;
	const blocked = locked || pending || wirePending;
	// A queued edit would interrupt a condition that is still being built.
	const held = locked || wirePending || editingCondition !== undefined;
	useLayoutEffect(() => session.connect(), [session]);
	const release = useRef<() => void>(undefined);
	useLayoutEffect(() => {
		// Nothing queued may run between the old props and the new ones.
		if (held) release.current ??= session.hold();
		backend.update(adapter, focus);
		if (held) return;
		release.current?.();
		release.current = undefined;
	});
	function start(op: Choice) {
		if (blocked) return;
		const known = new Set(drafts.map((c) => c.id));
		void session.start(op);
		const now = session.read();
		const waiting = now.drafts.find((c) => !known.has(c.id));
		if (waiting && now.pending === undefined) focus(waiting.id);
	}
	function change(
		c: Call,
		index: number,
		v: string,
		live = false,
		file?: File,
	) {
		if (!blocked) void session.change(c.id, index, file ?? v, { live });
	}
	function cancelArgument(c: Call, index: number) {
		const value = session.cancelArgument(c.id, index);
		return value === undefined ? undefined : { value };
	}
	const nodes: readonly CanvasNode[] = [
		...confirmed,
		...drafts
			.filter(
				(c) =>
					!c.existing &&
					!(pendingId === c.id && confirmed.some((n) => n.name === c.name)),
			)
			.map((c) => {
				const self = confirmed.find((n) => n.id === c.op.producer);
				const bindings = self
					? [{ argument: "self", kind: self.kind, stepId: self.id }]
					: [];
				for (const [i, arg] of c.op.arguments.entries()) {
					const port = c.ports?.[i];
					const n = confirmed.find((n) => n.id === port?.nodeId);
					if (n)
						bindings.push({ argument: arg.label, kind: n.kind, stepId: n.id });
				}
				return {
					id: c.id,
					name: c.name,
					kind: "scalar" as const,
					bindings,
					label: c.op.label,
				};
			}),
	];
	const latestDrop = useRef<
		(source: string, node: string, port: string, revision: number) => void
	>(() => {});
	useLayoutEffect(() => {
		latestDrop.current = (id, node, port, revision) => {
			if (graph?.revision !== revision || blocked) return;
			const source = confirmed.find((n) => n.id === id);
			const c = list.find((x) => x.id === node);
			if (!source || !c) return;
			const current = session
				.targets(singleOutput(graph, id))
				.find(({ target }) => target.nodeId === node && target.portId === port);
			if (current?.preview.status === "ready")
				change(
					c,
					c.op.arguments.findIndex((a) => a.label === port),
					source.name,
				);
		};
	});
	function targets(id: string) {
		const source = confirmed.find((n) => n.id === id);
		if (!source || blocked || !graph) return [];
		return session
			.targets(singleOutput(graph, id))
			.map(({ target, name, preview }) => ({
				name,
				description:
					preview.status === "ready"
						? preview.description
						: preview.status === "rejected"
							? preview.message
							: preview.status === "unchanged"
								? "Already connected."
								: "Input unavailable.",
				valid: preview.status === "ready",
				revision: graph.revision,
				connection: {
					producer: id,
					to: { stepId: target.nodeId, argument: target.portId },
				},
				accept: () => {
					if (preview.status !== "ready") return;
					latestDrop.current(id, target.nodeId, target.portId, graph.revision);
				},
			}));
	}
	return {
		setWirePending,
		inlineEdits,
		trackInline,
		editingCondition,
		setEditingCondition,
		controlVersion,
		created,
		controlDiscovery: writer && graph ? discovery : undefined,
		start,
		targets,
		list,
		blocked,
		pending: pending || wirePending,
		pendingId,
		change,
		discard: (c: Call) => session.discard(c.id),
		nodes,
		drafts,
		removed,
		undo: () => session.undo(),
		restore: () => session.redo(),
		cancelArgument,
		cancelRedo: () => session.cancelRedo(),
		rename: (c: Call, name: string) => {
			if (!blocked) void session.rename(c.id, name);
		},
	};
}
export const Calls = createContext<ReturnType<typeof useCalls> | undefined>(
	undefined,
);
