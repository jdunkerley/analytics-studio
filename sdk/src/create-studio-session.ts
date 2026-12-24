import type { EditResult } from "./edits";
import { IncompleteCalls } from "./incomplete-calls";
import {
	canEdit,
	type SessionCore,
	type StudioSession,
	type StudioState,
} from "./studio-session";
import { notifySubscribers } from "./subscribers";

/** Add incomplete calls to a backend's session, and one order for undo and redo. */
export function createStudioSession(core: SessionCore): StudioSession {
	const calls = new IncompleteCalls(core);
	const listeners = new Set<() => void>();
	let confirmed = core.read();
	let waiting = calls.read();
	function project(): StudioState {
		const { history } = confirmed;
		return Object.freeze({
			...confirmed,
			calls: waiting,
			history: Object.freeze({
				position: history.position,
				canUndo: history.canUndo || waiting.drafts.length > 0,
				canRedo: history.canRedo || waiting.removed.length > 0,
			}),
		});
	}
	let state = project();
	/** Returns false if nothing changed. */
	function update() {
		if (core.read() === confirmed && calls.read() === waiting) return false;
		confirmed = core.read();
		waiting = calls.read();
		state = project();
		return true;
	}
	// The calls follow the backend first, so one notification covers both.
	const leave = calls.subscribe(() => {
		if (update()) notifySubscribers(listeners);
	});
	calls.connect();
	const closed = () => state.connection === "closed";

	async function step(
		action: "undo" | "redo",
		confirm: () => Promise<EditResult>,
	): Promise<EditResult> {
		const { revision } = state.graph;
		// Marks the confirmed redo that this step asks for, if a removed call waits for it.
		const request = {};
		if (!closed()) {
			if (calls.read().pending !== undefined)
				return { status: "conflict", revision };
			// An incomplete call is not in the document, so its revision stays.
			if (
				canEdit(core.read()) &&
				(action === "undo" ? calls.undo() : calls.redo(request))
			)
				return {
					status: "committed",
					revision,
					description: action,
					affected: [],
				};
		}
		let landed = false;
		try {
			const result = await confirm();
			landed = result.status === "committed";
			return result;
		} finally {
			// Steps can overlap, so this must not cancel what another one asked for.
			if (!landed) calls.cancelRedo(request);
		}
	}
	return {
		calls,
		...(core.source && { source: core.source }),
		...(core.consent && { consent: core.consent }),
		...(core.controls && { controls: core.controls.bind(core) }),
		...(core.argumentForm && { argumentForm: core.argumentForm.bind(core) }),
		read: () => state,
		subscribe(listener) {
			if (closed()) return () => {};
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		discover: (request) => core.discover(request),
		preview: (edit) => core.preview(edit),
		commit: (edit) => core.commit(edit),
		undo: () => step("undo", () => core.undo()),
		redo: () => step("redo", () => core.redo()),
		close() {
			if (closed()) return;
			leave();
			calls.close();
			listeners.clear();
			core.close();
			update();
		},
	};
}
