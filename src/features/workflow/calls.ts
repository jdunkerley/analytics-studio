import {
	argumentTargets,
	bindArgument,
	type CallDraft as Call,
	CallSession,
	type CallChoice as Choice,
	feedPort,
	type GraphSnapshot,
	missingArguments,
	type Operation,
	refreshFeed,
	startCall,
} from "@analytics-studio/sdk";
import {
	createContext,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	appendStep,
	type CallAdapter,
	request,
	singleOutput,
	submit,
} from "./graph-edit";
import type { CanvasNode } from "./workflow-canvas";

const idleUpdates = { read: () => "", subscribe: () => () => {} };
export function useCalls(
	confirmed: readonly CanvasNode[],
	adapter: CallAdapter,
	locked: boolean,
	focus: (id: string) => void,
) {
	const { graph, writer, changed, local, discovery, immediate } = adapter;
	const updates = discovery?.controlUpdates ?? idleUpdates;
	const watch = useMemo(
		() => ({
			subscribe: updates.subscribe.bind(updates),
			read: updates.read.bind(updates),
		}),
		[updates],
	);
	const controlVersion = useSyncExternalStore(watch.subscribe, watch.read);
	const position = adapter.historyPosition ?? 0;
	const [store] = useState(() => new CallSession(graph, position));
	const [created, setCreated] = useState<
		ReadonlyMap<string, Call["liveChoices"]>
	>(() => new Map());
	const [editingCondition, setEditingCondition] = useState<string>();
	const {
		pending: pendingId,
		drafts,
		removed,
	} = useSyncExternalStore(store.subscribe, store.read);
	// A failed submission can retry only if it restored the same snapshot or
	// one of its rejected inputs has since been cancelled.
	const [retry] = useState(() => new WeakMap<Call["values"], GraphSnapshot>());
	function canRetry(c: Call, g: GraphSnapshot) {
		// Refreshed controls replace the graph without changing its revision.
		const allowed = retry.get(c.values);
		return allowed?.graphId === g.graphId && allowed.revision === g.revision;
	}
	const mayRetry = useEffectEvent(canRetry);
	const [inlineEdits, trackInline] = useState(0);
	const [wirePending, setWirePending] = useState(false);
	const pending = pendingId !== undefined;
	useLayoutEffect(() => store.sync(graph, position), [graph, position, store]);
	useEffect(() => {
		if (!graph || pending) return;
		let active = true;
		const retries = new Set<ReturnType<typeof setTimeout>>();
		async function refresh(c: Call, g: GraphSnapshot, attempt = 0) {
			try {
				if (c.existing && c.error && mayRetry(c, g)) {
					store.refresh(g, c, { ...c, revision: g.revision, choiceGraph: g });
					return;
				}
				if (c.graphId !== g.graphId || c.existing)
					throw Error("Workflow changed. Discard and edit this card again.");
				const producer = c.op.producer;
				if (!discovery?.discover)
					throw Error("Component discovery unavailable.");
				const r = await discovery.discover({
					graphId: g.graphId,
					revision: g.revision,
					context: producer
						? { kind: "append", producer: singleOutput(g, producer) }
						: { kind: "source" },
				});
				if (!active) return;
				if (r.kind === "unavailable") {
					if (!r.retryable) throw Error(r.message);
					const timer = setTimeout(
						() => {
							retries.delete(timer);
							if (active) void refresh(c, g, attempt + 1);
						},
						attempt === 0 ? 500 : 1000,
					);
					retries.add(timer);
					return;
				}
				const d =
					r.kind === "components" &&
					r.components.find((x) => x.key === c.op.component?.key);
				if (
					!d ||
					d.unavailable ||
					d.arguments.length !== c.op.arguments.length ||
					d.arguments.some((a, i) => a.label !== c.op.arguments[i]?.label)
				)
					throw Error("Function changed. Choose it again.");
				if (!active) return;
				const values = c.values.map((v, i) =>
					refreshFeed(g, d.arguments[i], c.ports?.[i], v),
				);
				const lost = c.values.findIndex((v, i) => v && !values[i]);
				const refreshed: Call = {
					...c,
					stale: false,
					error: c.stale ? undefined : c.error,
					revision: g.revision,
					choiceGraph: g,
					op: { ...c.op, component: d, arguments: d.arguments },
					values,
					ports: c.ports?.map((port, i) => (values[i] ? port : undefined)),
					...(lost >= 0 && {
						submitAfterRefresh: false,
						error:
							"Connection lost for " +
							d.arguments[lost]?.label +
							". Check this input before continuing.",
					}),
				};
				store.refresh(g, c, refreshed);
			} catch (e) {
				if (active)
					store.refresh(g, c, {
						...c,
						error: e instanceof Error ? e.message : "Could not refresh inputs.",
						choiceGraph: g,
						stale: true,
					});
			}
		}
		for (const c of drafts) {
			const changedRevision =
				c.graphId !== graph.graphId || c.revision !== graph.revision;
			const newMetadata =
				!local &&
				!immediate &&
				!c.existing &&
				c.graphId === graph.graphId &&
				c.choiceGraph !== graph;
			if ((!c.stale && changedRevision) || newMetadata) void refresh(c, graph);
		}
		return () => {
			active = false;
			for (const timer of retries) clearTimeout(timer);
		};
	}, [drafts, graph, discovery, pending, store, local, immediate]);
	const display = graph ?? (locked ? adapter.displayGraph : undefined);
	const existing: Call[] = (display?.nodes ?? []).flatMap((node) => {
		const d = node.parameters;
		if (!d) return [];
		const input = node.inputs.find((i) => i.id === "self")?.binding;
		const producer =
			input?.kind === "connection" ? input.source.nodeId : undefined;
		return [
			{
				id: node.id,
				existing: true,
				revision: display?.revision,
				graphId: display?.graphId,
				choiceGraph: display,
				name: node.name,
				values: d.defaults,
				op: {
					...d,
					id: d.key,
					producer,
					component: d,
					validate: () => undefined,
				},
			},
		];
	});
	const list = [
		...existing.filter((e) => !drafts.some((d) => d.id === e.id)),
		...drafts,
	];
	const blocked = locked || pending || wirePending;
	function update(c: Call) {
		if (blocked) return;
		return store.update(
			c,
			async () => {
				const op = c.op;
				if (graph && writer) {
					if (c.graphId !== graph.graphId || c.revision !== graph.revision)
						throw Error("Workflow changed. Check the inputs and try again.");
					const args = {
						operationId: op.component?.key ?? op.id,
						producer: op.producer
							? singleOutput(graph, op.producer)
							: undefined,
						values: c.values,
					};
					const edit = {
						...request(
							graph,
							c.existing
								? { kind: "configure", nodeId: c.id, ...args }
								: { kind: "create", name: c.name, ...args },
						),
						...(c.attachment && { attachment: c.attachment }),
					};
					const preview = writer.previewGraphEdit(edit);
					if (preview.status === "unchanged") {
						return;
					}
					if (preview.status !== "ready")
						throw Error(
							preview.status === "rejected"
								? preview.message
								: "Workflow changed. Try again.",
						);
					const result =
						c.existing && adapter.submitExisting
							? await adapter.submitExisting(edit, (g) =>
									retry.set(c.values, g),
								)
							: await submit(writer, edit);
					const createdId = !c.existing && result?.affected[0];
					if (createdId)
						setCreated((old) => new Map(old).set(createdId, c.liveChoices));
					changed?.();
					if (!c.existing && result?.affected[0] && !local)
						focus(result.affected[0]);
				} else if (local && op.append) {
					await appendStep(local, op as Operation, c.name, c.values, {
						current: local.read().revision,
					});
				} else throw Error("This project is read-only.");
			},
			!immediate,
			!local && !immediate && c.choiceGraph !== graph,
		);
	}
	const resume = useEffectEvent((c: Call) => {
		void update({ ...c, submitAfterRefresh: false });
	});
	useEffect(() => {
		// A queued edit would interrupt a condition that is still being built.
		if (!graph || blocked || editingCondition) return;
		const ready = drafts.find(
			(c) =>
				c.submitAfterRefresh &&
				!c.stale &&
				c.graphId === graph.graphId &&
				c.revision === graph.revision &&
				(local || immediate || c.choiceGraph === graph),
		);
		if (ready) resume(ready);
	}, [drafts, graph, blocked, editingCondition, local, immediate]);
	function start(op: Choice) {
		const id = crypto.randomUUID();
		const { name, values } = startCall(
			op,
			[...confirmed, ...drafts].map((n) => n.name),
		);
		if (missingArguments(op, values).length) focus(id);
		void update({
			id,
			op,
			name,
			values,
			revision: graph?.revision,
			graphId: graph?.graphId,
			choiceGraph: graph,
		});
	}
	function change(
		c: Call,
		index: number,
		v: string,
		live = false,
		file?: File,
	) {
		if (c.stale) return;
		const values = bindArgument(c.op, c.values, index, v, c.choiceGraph, c.id);
		if (!file && c.values[index] === values[index]) {
			if (c.error && graph && !blocked && canRetry(c, graph)) {
				// Unchanged values run once more, not on every Enter.
				retry.delete(c.values);
				void update({ ...c, error: undefined });
			}
			return;
		}
		// Other edits still need submitting once this one is restored.
		if (
			c.error &&
			values.every((value, i) => value === c.op.defaults?.[i]) &&
			store.cancelArgument(c, index)
		)
			return;
		const ports = values.map((value, i) =>
			i !== index && c.ports?.[i]
				? c.ports[i]
				: c.choiceGraph
					? feedPort(c.choiceGraph, c.op.arguments[i], value)
					: undefined,
		);
		const liveChoices = new Map(c.liveChoices);
		const label = c.op.arguments[index]?.label;
		if (label) {
			if (live) liveChoices.set(label, v);
			else liveChoices.delete(label);
		}
		void update({
			...c,
			liveChoices,
			attachment: file
				? { file, index }
				: c.attachment?.index === index
					? undefined
					: c.attachment,
			error: undefined,
			ports,
			values,
		});
	}
	function cancelArgument(c: Call, index: number) {
		const restored = store.cancelArgument(c, index);
		// Allow Enter to submit the remaining edits without retyping them.
		if (restored?.draft && graph && c.revision === graph.revision)
			retry.set(restored.draft.values, graph);
		return restored;
	}
	const { discard, undo, restore } = store;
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
			if (!graph || graph.revision !== revision || blocked) return;
			const source = confirmed.find((n) => n.id === id);
			const c = list.find((x) => x.id === node);
			if (!source || !c) return;
			const current = argumentTargets(graph, singleOutput(graph, id), [c]).find(
				({ target }) => target.nodeId === node && target.portId === port,
			);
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
		return argumentTargets(graph, singleOutput(graph, id), list).map(
			({ target, name, preview }) => ({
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
			}),
		);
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
		discard,
		nodes,
		drafts,
		removed,
		undo,
		restore,
		cancelArgument,
		cancelRedo: store.cancelRedo,
		rename: (c: Call, name: string) => update({ ...c, name }),
	};
}
export const Calls = createContext<ReturnType<typeof useCalls> | undefined>(
	undefined,
);
