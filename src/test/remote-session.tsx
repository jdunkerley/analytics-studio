import {
	createStudioSession,
	type EditResult,
	type GraphDiscovery,
	type GraphEditor,
	type GraphSnapshot,
	notifySubscribers,
	readOnlySession,
	type SessionCore,
	type SessionState,
	type SourceDraft,
	type StudioSession,
	type WorkflowSnapshot,
	withProducer,
} from "@analytics-studio/sdk";
import { type ReactNode, useLayoutEffect, useState } from "react";

/** What a test supplies: a graph, and functions that answer for the backend. */
export interface Remote {
	readonly graph: GraphSnapshot;
	readonly discovery: GraphDiscovery;
	readonly writer?: GraphEditor;
	readonly document?: WorkflowSnapshot;
	/** Code that is not confirmed. */
	readonly draft?: SourceDraft;
	/** Called after each confirmed edit. */
	readonly changed?: () => void;
	readonly history?: {
		readonly historyPosition?: number;
		readonly canUndo: boolean;
		readonly canRedo: boolean;
		undo(): Promise<void>;
		redo(): Promise<void>;
	};
}

/** A session over those functions. It waits for every write. The graph only changes when
 * the test supplies another one. */
function remoteSession(initial: Remote) {
	let remote = initial;
	let connection: SessionState["connection"] = "open";
	let pending: SessionState["pending"];
	const listeners = new Set<() => void>();
	function project(): SessionState {
		const { graph, history, discovery, writer, document, draft } = remote;
		const { capabilities: can } = graph;
		return {
			graph,
			capabilities: {
				code: can.editSource ? "draft" : "read",
				execution: can.execution,
				history: !!history,
				append: true,
				configure: true,
				...(writer && can.createSource && { createSource: true }),
				...(writer && can.rename && { rename: true }),
				...(writer && can.setExpression && { setExpression: true }),
				...(writer && can.connect && { connect: true }),
			},
			document,
			draft,
			logs: [],
			pending,
			connection,
			authorized: !!discovery.automaticControls,
			controlVersion: discovery.controlUpdates?.read(),
			history: {
				position: history?.historyPosition ?? 0,
				canUndo: !!history?.canUndo,
				canRedo: !!history?.canRedo,
			},
		};
	}
	let state = project();
	function publish() {
		state = project();
		notifySubscribers(listeners);
	}
	let leave = () => {};
	function watch() {
		leave();
		const updates = remote.discovery.controlUpdates;
		leave = updates?.subscribe(publish) ?? (() => {});
	}
	watch();
	async function write(
		kind: "edit" | "history",
		send: () => Promise<EditResult>,
	): Promise<EditResult> {
		if (connection === "lost")
			return { status: "rejected", message: "Connection lost." };
		if (pending) return { status: "conflict", revision: state.graph.revision };
		pending = { kind };
		publish();
		const result = await send().catch(
			(error: Error): EditResult => ({
				status: "rejected",
				message: error.message,
			}),
		);
		pending = undefined;
		publish();
		return result;
	}
	const step = (action: "undo" | "redo") => () =>
		write("history", async () => {
			await remote.history?.[action]();
			return {
				status: "committed",
				revision: state.graph.revision,
				description: action,
				affected: [],
			};
		});
	const core: SessionCore = {
		read: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		discover: async (request) =>
			withProducer(request.context, await remote.discovery.discover(request)),
		preview: async (edit) =>
			remote.writer?.previewGraphEdit(edit) ?? {
				status: "rejected",
				message: "This project is read-only.",
			},
		async commit(edit) {
			const { writer } = remote;
			if (!writer)
				return { status: "rejected", message: "This project is read-only." };
			if (connection === "open" && !pending) {
				const plan = writer.previewGraphEdit(edit);
				if (plan.status !== "ready") return plan;
			}
			const result = await write("edit", () => writer.commitGraphEdit(edit));
			if (result.status === "committed") remote.changed?.();
			return result;
		},
		undo: step("undo"),
		redo: step("redo"),
		...(initial.discovery.controls && {
			controls: async (request, signal) =>
				remote.discovery.controls?.(request, signal) ?? {
					kind: "unavailable",
					message: "No choices.",
				},
		}),
		argumentForm: (editor, value) =>
			remote.discovery.argumentForm?.(editor, value),
		close() {
			connection = "closed";
			leave();
			listeners.clear();
			state = project();
		},
	};
	return {
		session: createStudioSession(core),
		update(next: Remote, lost: boolean) {
			const now = lost ? "lost" : "open";
			if (next === remote && now === connection) return;
			remote = next;
			connection = now;
			watch();
			publish();
		},
	};
}
/** The session that shows these props. It follows them as the test replaces them. */
export function useRemoteSession(remote: Remote, lost = false) {
	const [{ session, update }] = useState(() => remoteSession(remote));
	useLayoutEffect(() => update(remote, lost));
	return session;
}
/** Give a canvas that session. */
export function RemoteStudio({
	remote,
	lost,
	children,
}: {
	remote: Remote;
	lost?: boolean;
	children: (session: StudioSession) => ReactNode;
}) {
	const session = useRemoteSession(remote, lost);
	return children(session);
}
/** A project that can only be read, for tests of what surrounds the canvas. */
export const viewSession = (snapshot: WorkflowSnapshot) =>
	createStudioSession(readOnlySession("view", snapshot));
