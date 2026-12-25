import {
	canEdit,
	DraftSession,
	discoverGraph,
	type EditResult,
	type GraphSnapshot,
	notifySubscribers,
	type SessionCapabilities,
	type SessionCore,
	type SessionState,
	SourceConflict,
	type SourceDraft,
	type SourceDrafts,
	type SourceResult,
	snapshotResults,
	withProducer,
} from "@analytics-studio/sdk";
import {
	LostReply,
	lostConnection,
	type Project,
	type Provider,
} from "./projects";

// Translate the server's flags. Enso has no insert, bypass, move or delete.
function capabilities({
	capabilities: can,
}: GraphSnapshot): SessionCapabilities {
	return Object.freeze({
		code: can.editSource ? "draft" : "read",
		execution: can.execution,
		history: can.history,
		append: true,
		configure: true,
		...(can.createSource && { createSource: true }),
		...(can.rename && { rename: true }),
		...(can.setExpression && { setExpression: true }),
		...(can.connect && { connect: true }),
	});
}

function sameDraft(a: SourceDraft | undefined, b: SourceDraft | undefined) {
	return (
		a?.source === b?.source &&
		a?.status === b?.status &&
		a?.baseRevision === b?.baseRevision &&
		a?.diagnostic === b?.diagnostic
	);
}

/** Connect to an Enso project. Closing `project` abandons an `open` that is under way.
 * Code still uses the project beside its session, until slice 9 of
 * docs/superpowers/specs/2026-12-23-studio-session-design.md. */
export function connectEnso(provider: Provider) {
	let disconnect = () => {};
	const project = provider.connect(() => disconnect());
	return {
		project,
		async open(): Promise<SessionCore> {
			try {
				await project.readWorkflow();
			} catch (error) {
				project.close();
				throw error;
			}
			return present(project, provider.label, (listener) => {
				disconnect = listener;
			});
		},
	};
}
/** Open an Enso project and present it as a session. The connection keeps its own transport. */
export const openEnsoSession = (provider: Provider) =>
	connectEnso(provider).open();

function present(
	project: Project,
	label: string,
	onLost: (listener: () => void) => void,
): SessionCore {
	const lost = { message: lostConnection(label) };
	function confirm() {
		const graph = project.readGraph();
		const document = project.snapshot();
		return {
			graph,
			document,
			capabilities: capabilities(graph),
			results: snapshotResults(graph, document),
			logs: document.logs,
			history: Object.freeze({
				position: project.historyPosition ?? 0,
				canUndo: project.canUndo,
				canRedo: project.canRedo,
			}),
		};
	}
	let confirmed = confirm();
	let connection: SessionState["connection"] = "open";
	let pending: SessionState["pending"];
	const closed = () => connection === "closed";
	const editable = confirmed.capabilities.code === "draft";

	// Code that the server is running. It cannot be cancelled, only outlived.
	let running = false;
	// The server has moved on, so this page can no longer send Code.
	let stranded = false;
	// Each submission hears only about its own run.
	let report: (outcome: SourceResult) => void = () => {};
	const drafts = new DraftSession(
		{
			async applySource(source, baseRevision) {
				const tell = report;
				const { revision: before } = confirmed.graph;
				try {
					const result = await project.applySource(source, baseRevision, () => {
						running = true;
						publish();
					});
					const { revision } = result;
					tell(
						revision === before
							? { status: "unchanged" }
							: {
									status: "committed",
									revision,
									description: "Edit Code",
									affected: [],
								},
					);
					return result;
				} catch (error) {
					stranded = error instanceof SourceConflict;
					tell(failure(error));
					throw error;
				} finally {
					running = false;
				}
			},
		},
		confirmed.document,
		confirmed.graph.revision,
	);
	function draft(): SourceDraft | undefined {
		const { status, source, revision, diagnostic } = drafts.read();
		if (status === "applied") return;
		return {
			source,
			baseRevision: revision,
			status:
				revision !== confirmed.graph.revision || stranded
					? "conflict"
					: status === "invalid"
						? "invalid"
						: running && connection === "open"
							? "pending"
							: "editing",
			...(diagnostic !== undefined && { diagnostic }),
		};
	}
	const snapshot = (): SessionState =>
		Object.freeze({
			...confirmed,
			draft: draft(),
			pending: closed() ? undefined : pending,
			connection,
			...(editable && {
				authorized: project.consent?.authorized === true,
				controlVersion: project.discovery.controlUpdates?.read(),
			}),
		});
	let state = snapshot();
	const listeners = new Set<() => void>();
	function publish() {
		state = snapshot();
		notifySubscribers(listeners);
	}

	/** The project has moved on and the draft that did it settles next. That announces
	 * both, so that Code and its document change together. */
	function settling() {
		const { status, revision } = drafts.read();
		return status === "pending" && revision !== confirmed.graph.revision;
	}
	let syncing = false;
	const leaveProject = project.subscribe(() => {
		const { revision } = project.readGraph();
		const landed = revision !== confirmed.graph.revision;
		confirmed = confirm();
		if (landed) pending = undefined;
		syncing = true;
		drafts.sync(confirmed.document, revision);
		syncing = false;
		if (!settling()) publish();
	});
	const leaveDrafts = drafts.subscribe(() => {
		// The draft waits before consent and size checks. Show that only once it is sent.
		if (syncing || (drafts.read().status === "pending" && !running)) return;
		// Leaving text as it was, or discarding nothing, is not a change.
		if (sameDraft(state.draft, draft())) return;
		publish();
	});
	const leaveControls = editable
		? project.discovery.controlUpdates?.subscribe(() => {
				if (!settling()) publish();
			})
		: undefined;
	onLost(() => {
		if (closed()) return;
		connection = "lost";
		pending = undefined;
		publish();
	});

	const conflict = () => ({
		status: "conflict" as const,
		revision: state.graph.revision,
	});
	function failure(error: unknown) {
		if (error instanceof SourceConflict) return conflict();
		const message =
			error instanceof Error ? error.message : "Could not apply the edit.";
		// The server can have saved a write whose answer never came, even if this page
		// stopped waiting because it closed the project.
		const status =
			error instanceof LostReply ? ("unknown" as const) : ("rejected" as const);
		return { status, message };
	}
	/** A subscriber can close the session on hearing that its write was saved. */
	const mayHaveSaved = ({ status }: SourceResult) =>
		status === "committed" || status === "unknown";
	function refuse() {
		if (connection === "lost") return { status: "rejected" as const, ...lost };
		if (!canEdit(state)) return conflict();
	}
	function begin(next: NonNullable<SessionState["pending"]>) {
		pending = next;
		publish();
	}
	async function settle(write: Promise<EditResult>) {
		const mine = pending;
		const { revision } = confirmed.graph;
		const result = await write.catch(failure);
		if (closed()) return mayHaveSaved(result) ? result : conflict();
		// The write suited the revision shown here, so the server has left it. This page
		// cannot fetch the newer project, and every later write would conflict too.
		const overtaken =
			result.status === "conflict" && project.readGraph().revision === revision;
		if (overtaken) connection = "lost";
		// A confirmed write has already been announced without its pending state.
		if (overtaken || (mine && pending === mine)) {
			pending = undefined;
			publish();
		}
		// The client gives other reasons when the write had not been sent yet.
		if (connection === "lost" && (overtaken || result.status === "rejected"))
			return { status: "rejected" as const, ...lost };
		// Report the revision that is readable here, not the one the server has reached.
		return result.status === "conflict" ? conflict() : result;
	}
	async function restore(action: "undo" | "redo"): Promise<EditResult> {
		const refused = refuse();
		if (refused) return refused;
		if (!(action === "undo" ? project.canUndo : project.canRedo))
			return { status: "unchanged" };
		begin({ kind: "history" });
		return settle(
			project.history(action).then(() => ({
				status: "committed",
				revision: project.readGraph().revision,
				description: action,
				affected: [],
			})),
		);
	}
	const source: SourceDrafts = {
		submitDelay: 400,
		change(text) {
			if (!closed()) drafts.change(text);
		},
		async submit() {
			if (connection === "lost") return { status: "rejected", ...lost };
			if (closed() || state.pending) return conflict();
			const { draft } = state;
			if (!draft) return { status: "unchanged" };
			if (draft.status === "conflict" || draft.status === "pending")
				return conflict();
			// Stays empty if another submission is still being checked.
			let outcome: SourceResult | undefined;
			report = (result) => {
				outcome = result;
			};
			await drafts.apply();
			if (!outcome || (closed() && !mayHaveSaved(outcome))) return conflict();
			// Newer text replaced the Code that failed, so its reason no longer applies.
			return outcome.status === "rejected" &&
				connection === "open" &&
				drafts.read().source !== draft.source
				? { status: "superseded" }
				: outcome;
		},
		discard() {
			if (!closed() && state.draft) drafts.discard();
		},
	};
	const { controls } = project.discovery;
	return {
		...(editable &&
			controls && {
				async controls(request, signal) {
					if (closed()) return { kind: "conflict" };
					if (connection === "lost") return { kind: "unavailable", ...lost };
					// Asking can also ask for consent.
					const before = state.authorized;
					const answer = controls(request, signal);
					if (before !== (project.consent?.authorized === true)) publish();
					try {
						return await answer;
					} catch (error) {
						if (closed()) return { kind: "conflict" };
						throw error;
					}
				},
				argumentForm: project.discovery.argumentForm,
			}),
		...(editable && {
			source,
			consent: {
				authorize() {
					if (connection !== "open") return state.authorized === true;
					const before = state.authorized;
					const granted = project.consent?.authorize() === true;
					if (granted !== before) publish();
					return granted;
				},
			},
		}),
		read: () => state,
		subscribe(listener) {
			if (closed()) return () => {};
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async discover(request) {
			if (closed()) return { kind: "conflict" };
			if (connection === "lost") return { kind: "unavailable", ...lost };
			if (!canEdit(state)) return { kind: "conflict" };
			const { graph, capabilities } = confirmed;
			const { kind } = request.context;
			// The server treats an unknown query as an error that ends the session, so these
			// are answered here. A stale one is a conflict, whatever the project can do.
			if (kind === "insert" || kind === "actions" || kind === "sources") {
				if (
					request.graphId !== graph.graphId ||
					request.revision !== graph.revision
				)
					return { kind: "conflict" };
				if (kind === "insert")
					return {
						kind: "unavailable",
						message: "Enso projects cannot insert a step on a connection.",
					};
				if (kind === "sources" && !capabilities.connect)
					return { kind: "unavailable", message: "Connections are read-only." };
				return discoverGraph(graph, request, project, () => [], capabilities);
			}
			try {
				const found = await project.discovery.discover(request);
				return withProducer(request.context, found);
			} catch (error) {
				// Closing cancels the request. Nothing was lost.
				if (closed()) return { kind: "conflict" };
				throw error;
			}
		},
		async preview(edit) {
			return refuse() ?? project.previewGraphEdit(edit);
		},
		async commit(edit) {
			const refused = refuse();
			if (refused) return refused;
			const plan = project.previewGraphEdit(edit);
			if (plan.status === "conflict") return conflict();
			if (plan.status !== "ready") return plan;
			const [nodeId] = plan.affected;
			const result = await settle(
				project.commitGraphEdit(edit, () =>
					begin({ kind: "edit", ...(nodeId !== undefined && { nodeId }) }),
				),
			);
			if (result.status !== "committed") return result;
			// The reply also carries the whole project, which the state already holds.
			const { status, revision, description, affected } = result;
			return { status, revision, description, affected };
		},
		undo: () => restore("undo"),
		redo: () => restore("redo"),
		close() {
			if (closed()) return;
			connection = "closed";
			leaveProject();
			leaveDrafts();
			leaveControls?.();
			listeners.clear();
			state = snapshot();
			project.close();
		},
	};
}
