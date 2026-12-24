import {
	type CallDraft as Call,
	type ComponentDescriptor,
	canEdit,
	type StudioSession,
	singleOutput,
} from "@analytics-studio/sdk";
import { createContext, useLayoutEffect, useRef, useState } from "react";
import { useStudio } from "./studio";
import type { CanvasNode } from "./workflow-canvas";

/** The cards of a session, and what the canvas adds while the user works on them.
 * `locked` says that something on the canvas must not be interrupted. `focus` hears of a
 * new card that waits for its input or was refused. `fieldOpen` says that a name, an
 * expression or Bike's reconnect form is open. */
export function useCalls(
	confirmed: readonly CanvasNode[],
	session: StudioSession,
	locked: boolean,
	focus: (id: string) => void,
	fieldOpen = false,
) {
	const state = useStudio(session);
	const { graph } = state;
	const {
		cards: list,
		drafts,
		removed,
		created,
		pending: pendingId,
	} = state.calls;
	const [editingCondition, setEditingCondition] = useState<string>();
	const [inlineEdits, trackInline] = useState(0);
	const [wirePending, setWirePending] = useState(false);
	const pending = pendingId !== undefined;
	const blocked = locked || pending || wirePending || !canEdit(state);
	/** The canvas accepts no edits, and not just because the user is making one. */
	const paused = blocked && !fieldOpen && editingCondition === undefined;
	// A queued edit would interrupt a condition that is still being built.
	const held = locked || wirePending || editingCondition !== undefined;
	useLayoutEffect(() => {
		const release = session.calls.hold();
		if (!held) return release();
		// This also runs when the canvas goes, while its session is still open. The user may
		// have agreed to discard what is queued, so only a canvas that stays runs it.
		return () => release({ resume: false });
	}, [session, held]);
	function start(component: ComponentDescriptor) {
		if (blocked) return;
		void session.calls.start(component).then((id) => {
			const card = session.read().calls.drafts.find((c) => c.id === id);
			// A refused card must not take the focus from what the user turned to meanwhile.
			const free = document.activeElement === document.body;
			if (card && (!card.error || free)) focus(id);
		});
	}
	function change(
		c: Call,
		index: number,
		v: string,
		live = false,
		file?: File,
	) {
		if (!blocked) void session.calls.change(c.id, index, file ?? v, { live });
	}
	function cancelArgument(c: Call, index: number) {
		const value = session.calls.cancelArgument(c.id, index);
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
			if (graph.revision !== revision || blocked) return;
			const source = confirmed.find((n) => n.id === id);
			const c = list.find((x) => x.id === node);
			if (!source || !c) return;
			const current = session.calls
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
		if (!source || blocked) return [];
		return session.calls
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
				target,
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
		controlVersion: state.controlVersion,
		created,
		controls: session.controls,
		argumentForm: session.argumentForm,
		/** Live choices can be looked up without asking the user first. */
		authorized: state.authorized !== false,
		start,
		targets,
		list,
		blocked,
		paused,
		pending: pending || wirePending,
		pendingId,
		change,
		discard: (c: Call) => session.calls.discard(c.id),
		nodes,
		drafts,
		removed,
		cancelArgument,
		rename: (c: Call, name: string) => {
			if (!blocked) void session.calls.rename(c.id, name);
		},
	};
}
export const Calls = createContext<ReturnType<typeof useCalls> | undefined>(
	undefined,
);
