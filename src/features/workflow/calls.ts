import type { WorkflowSession } from "@analytics-studio/sdk";
import {
	argumentTargets,
	bindArgument,
	feedPort,
	type GraphEditor,
	type GraphSnapshot,
	missingArguments,
	type Operation,
	type PortRef,
	refreshFeed,
	startCall,
} from "@analytics-studio/sdk";
import {
	createContext,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from "react";
import type { RemotePicker } from "./add-step";
import {
	appendStep,
	type CanvasEditor,
	request,
	singleOutput,
	submit,
} from "./graph-edit";
import type { CanvasNode } from "./workflow-canvas";
export type Choice = Omit<Operation, "append"> &
	Partial<Pick<Operation, "append">>;
type Call = {
	id: string;
	op: Choice;
	name: string;
	values: readonly string[];
	// Resolve each visible feed label against the revision that supplied its choices.
	choiceGraph?: GraphSnapshot;
	ports?: readonly (PortRef | undefined)[];
	existing?: boolean;
	revision?: number;
	stale?: boolean;
	submitAfterRefresh?: boolean;
	graphId?: string;
	error?: string;
};
type Bridge = {
	graph?: GraphSnapshot;
	writer?: GraphEditor;
	changed?: () => void;
	local?: WorkflowSession;
};
function bridge(
	session?: WorkflowSession | CanvasEditor,
	remote?: RemotePicker,
): Bridge {
	if (!session)
		return {
			graph: remote?.graph,
			writer: remote?.writer,
			changed: remote?.changed,
		};
	if ("editor" in session)
		return {
			graph: session.editor.readGraph(),
			writer: session.editor,
			changed: session.changed,
		};
	return {
		graph: session.readGraph?.(),
		writer: session.graphControls ? session : undefined,
		local: session,
	};
}
export function useCalls(
	confirmed: readonly CanvasNode[],
	session: WorkflowSession | CanvasEditor | undefined,
	remote: RemotePicker | undefined,
	locked: boolean,
	focus: (id: string) => void,
) {
	const { graph, writer, changed, local } = bridge(session, remote);
	const [inlineEdits, trackInline] = useState(0);
	const [pending, setPending] = useState<string>();
	const guard = useRef(false);
	const [drafts, set] = useState<Call[]>([]);
	const [removed, redo] = useState<Call[]>([]);

	useEffect(() => {
		if (!graph || pending) return;
		let active = true;
		const retries = new Set<ReturnType<typeof setTimeout>>();
		async function refresh(c: Call, g: GraphSnapshot, attempt = 0) {
			try {
				if (c.graphId !== g.graphId || c.existing)
					throw Error("Workflow changed. Discard and edit this card again.");
				const producer = c.op.producer;
				const discovery =
					remote?.discovery ??
					(session && "editor" in session ? session.editor : local);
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
				set((prev) => prev.map((x) => (x === c ? refreshed : x)));
			} catch (e) {
				if (active)
					set((prev) =>
						prev.map((x) =>
							x === c
								? {
										...c,
										error:
											e instanceof Error
												? e.message
												: "Could not refresh inputs.",
										choiceGraph: g,
										stale: true,
									}
								: x,
						),
					);
			}
		}
		for (const c of drafts) {
			const changedRevision =
				c.graphId !== graph.graphId || c.revision !== graph.revision;
			const newMetadata =
				remote &&
				!c.existing &&
				c.graphId === graph.graphId &&
				c.choiceGraph !== graph;
			if ((!c.stale && changedRevision) || newMetadata) void refresh(c, graph);
		}
		return () => {
			active = false;
			for (const timer of retries) clearTimeout(timer);
		};
	}, [drafts, graph, local, pending, remote, session]);
	const existing: Call[] = (graph?.nodes ?? []).flatMap((node) => {
		const d = node.parameters;
		if (!d) return [];
		const input = node.inputs.find((i) => i.id === "self")?.binding;
		const producer =
			input?.kind === "connection" ? input.source.nodeId : undefined;
		return [
			{
				id: node.id,
				existing: true,
				revision: graph?.revision,
				graphId: graph?.graphId,
				choiceGraph: graph,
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
	const blocked = locked || !!pending;
	function drop(id: string) {
		set((prev) => prev.filter((c) => c.id !== id));
	}
	function save(c: Call) {
		set((prev) =>
			prev.some((x) => x.id === c.id)
				? prev.map((x) => (x.id === c.id ? c : x))
				: [...prev, c],
		);
	}
	async function update(c: Call) {
		if (guard.current || locked) return;
		redo([]);
		if (missingArguments(c.op, c.values).length) {
			save({ ...c, submitAfterRefresh: false });
			return;
		}
		// Finishing a new card while its inputs refresh is still one user submission.
		if (
			graph &&
			c.graphId === graph.graphId &&
			!c.existing &&
			c.revision !== graph.revision
		) {
			save({ ...c, submitAfterRefresh: true });
			return;
		}
		if (!session || !("editor" in session)) save(c);
		guard.current = true;
		setPending(c.id);
		try {
			const op = c.op;
			if (graph && writer) {
				if (c.graphId !== graph.graphId || c.revision !== graph.revision)
					throw Error("Workflow changed. Check the inputs and try again.");
				const args = {
					operationId: op.component?.key ?? op.id,
					producer: op.producer ? singleOutput(graph, op.producer) : undefined,
					values: c.values,
				};
				const edit = request(
					graph,
					c.existing
						? { kind: "configure", nodeId: c.id, ...args }
						: { kind: "create", name: c.name, ...args },
				);
				const preview = writer.previewGraphEdit(edit);
				if (preview.status === "unchanged") {
					drop(c.id);
					return;
				}
				if (preview.status !== "ready")
					throw Error(
						preview.status === "rejected"
							? preview.message
							: "Workflow changed. Try again.",
					);
				const result = await submit(writer, edit);
				changed?.();
				if (!c.existing && result?.affected[0] && !local)
					focus(result.affected[0]);
			} else if (local && op.append) {
				await appendStep(local, op as Operation, c.name, c.values, {
					current: local.read().revision,
				});
			} else throw Error("This project is read-only.");
			drop(c.id);
		} catch (e) {
			save({ ...c, error: e instanceof Error ? e.message : "Unable to save." });
		} finally {
			guard.current = false;
			setPending(undefined);
		}
	}
	const resume = useEffectEvent((c: Call) => {
		void update({ ...c, submitAfterRefresh: false });
	});
	useEffect(() => {
		if (!graph || pending || locked) return;
		const ready = drafts.find(
			(c) =>
				c.submitAfterRefresh &&
				!c.stale &&
				c.graphId === graph.graphId &&
				c.revision === graph.revision,
		);
		if (ready) resume(ready);
	}, [drafts, graph, pending, locked]);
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
	function change(c: Call, index: number, v: string) {
		if (c.stale) return;
		const values = bindArgument(c.op, c.values, index, v);
		if (c.values[index] === values[index]) return;
		const ports = values.map((value, i) =>
			i !== index && c.ports?.[i]
				? c.ports[i]
				: c.choiceGraph
					? feedPort(c.choiceGraph, c.op.arguments[i], value)
					: undefined,
		);
		void update({
			...c,
			error: undefined,
			ports,
			values,
		});
	}
	function discard(c: Call) {
		drop(c.id);
		redo((prev) => [...prev, c]);
	}
	function undo() {
		const c = drafts.at(-1);
		if (c) discard(c);
	}
	function restore() {
		const c = removed.at(-1);
		if (c) {
			save(c);
			redo((prev) => prev.slice(0, -1));
		}
	}
	const nodes: readonly CanvasNode[] = [
		...confirmed,
		...drafts
			.filter(
				(c) =>
					!c.existing &&
					!(pending === c.id && confirmed.some((n) => n.name === c.name)),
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
					const c = list.find((x) => x.id === target.nodeId);
					if (c)
						change(
							c,
							c.op.arguments.findIndex((a) => a.label === target.portId),
							source.name,
						);
				},
			}),
		);
	}
	return {
		inlineEdits,
		trackInline,
		start,
		targets,
		list,
		blocked,
		pending,
		change,
		discard,
		nodes,
		drafts,
		removed,
		undo,
		restore,
		rename: (c: Call, name: string) => update({ ...c, name }),
	};
}
export const Calls = createContext<ReturnType<typeof useCalls> | undefined>(
	undefined,
);
