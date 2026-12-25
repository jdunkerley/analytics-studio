import type { EditResult } from "./edits";
import { IncompleteCalls } from "./incomplete-calls";
import {
	canEdit,
	type SessionCore,
	type StudioSession,
	type StudioState,
} from "./studio-session";
import { notifySubscribers } from "./subscribers";

/** Add incomplete calls to a backend's session, and one order for undo and redo. A backend
 * that cannot be presented is closed, because nobody else holds it. */
export function createStudioSession(core: SessionCore): StudioSession {
	try {
		return present(core);
	} catch (cause) {
		try {
			core.close();
		} catch {
			// The first failure says more than the one that followed from it.
		}
		throw cause;
	}
}
function present(core: SessionCore): StudioSession {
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

	let stopWaiting = () => {};
	const ended = new Promise<void>((done) => {
		stopWaiting = done;
	});
	/** The end of the last step that had to wait. */
	let turn: Promise<void> | undefined;
	/** Take a step at once, unless an earlier one still waits. Steps that wait run one after
	 * another, in the order of the calls. */
	async function step(
		action: "undo" | "redo",
		confirm: () => Promise<EditResult>,
	): Promise<EditResult> {
		// While a step forward is not known to be a redo, neither is what comes next.
		const unclear = () =>
			action === "redo" && !closed() ? calls.explained() : undefined;
		const before = turn;
		let wait = before ? undefined : unclear();
		if (!before && !wait) return take(action, confirm);
		let end = () => {};
		const mine = new Promise<void>((done) => {
			end = done;
		});
		turn = mine;
		try {
			// The backend may never answer the step before, but closing ends every wait.
			await Promise.race([before, ended]);
			for (wait ??= unclear(); wait; wait = unclear()) await wait;
			return await take(action, confirm);
		} finally {
			if (turn === mine) turn = undefined;
			end();
		}
	}
	async function take(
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
		let landed: number | undefined;
		try {
			const result = await confirm();
			if (result.status === "committed") landed = result.revision;
			return result;
		} finally {
			// Another edit can land while this waits, so name the step that was this one.
			if (action === "redo") calls.endRedo(request, landed);
		}
	}
	return {
		calls,
		...(core.source && { source: core.source }),
		...(core.consent && { consent: core.consent }),
		...(core.controls && { controls: core.controls.bind(core) }),
		...(core.argumentForm && { argumentForm: core.argumentForm.bind(core) }),
		...(core.files && { files: core.files }),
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
		discard() {
			// A queued call would run once no draft holds it back.
			calls.clear();
			core.source?.discard();
		},
		close() {
			if (closed()) return;
			stopWaiting();
			leave();
			calls.close();
			listeners.clear();
			core.close();
			update();
		},
	};
}
