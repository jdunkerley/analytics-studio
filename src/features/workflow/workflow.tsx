import type {
	EvaluationState,
	Preview,
	SourceDraftEditor,
	Step,
	StudioSession,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { DraftSession, type ObservableEditor } from "@analytics-studio/sdk";
import {
	Component,
	lazy,
	type ReactNode,
	Suspense,
	useContext,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { LeaveGuard, StatusSlot } from "@/features/shell/shell";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, Terminal } from "@/ui/icons";
import { useStudio } from "./studio";
import { highlights } from "./syntax";
import { WorkflowCanvas } from "./workflow-canvas";

export function ReadOnlyCode({ snapshot }: { snapshot: WorkflowSnapshot }) {
	const parts = [];
	let cursor = 0;
	for (const mark of highlights(snapshot)) {
		if (mark.from < cursor) continue;
		parts.push(
			snapshot.source.slice(cursor, mark.from),
			<span
				key={mark.from}
				data-tone={mark.tone}
				className={"syntax " + mark.style}
			>
				{snapshot.source.slice(mark.from, mark.to)}
			</span>,
		);
		cursor = mark.to;
	}
	return (
		<pre>
			{parts}
			{snapshot.source.slice(cursor)}
		</pre>
	);
}
const SourceEditor = lazy(() => import("./source-editor"));

class EditorBoundary extends Component<{ children: ReactNode }> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		return this.state.failed ? (
			<p role="alert">Could not load the editor. Reload the page to retry.</p>
		) : (
			this.props.children
		);
	}
}
// Source cards represent a single output with the same node ID. Code drafts
// and pending evaluations retain their embedded source previews.
function cardResults(
	session: WorkflowSession | undefined,
	revision: number | undefined,
) {
	type Lookup = (step: Step) => Preview | undefined;
	const embedded: Lookup = (step) => step.result;
	const missing: Lookup = () => undefined;
	if (!session?.projectsResults) return embedded;
	try {
		const graph = session.readGraph();
		if (!graph) return missing;
		if (!graph.capabilities.execution || graph.revision !== revision)
			return missing;
		const results = session.readResults();
		if (!results) return missing;
		if (results.graphId !== graph.graphId || results.revision !== revision)
			return missing;
		const previews = new Map<string, Preview>();
		const ports = new Map(
			graph.nodes.map((node) => [
				node.id,
				node.outputs.length === 1 ? node.outputs[0]?.id : undefined,
			]),
		);
		for (const { output, preview } of results.outputs) {
			if (ports.get(output.nodeId) === output.portId)
				previews.set(output.nodeId, preview);
		}
		return (step: Step) => {
			const preview = previews.get(step.id);
			return preview?.kind === step.result.kind ? preview : undefined;
		};
	} catch {
		return missing;
	}
}

const noopSubscribe = () => () => {};
const noState = () => undefined;
export function Workflow({
	session: studio,
	active,
	snapshot,
	editing,
	sourceEditor,
	sourceRevision,
}: {
	session: StudioSession;
	/** False while another project covers this one. */
	active?: boolean;
	snapshot: WorkflowSnapshot;
	/** For Code, results and the menus that slices 8 and 9 of the session spec move. */
	editing?: { session: WorkflowSession; state: EvaluationState };
	sourceEditor?: SourceDraftEditor;
	sourceRevision?: number;
}) {
	const [session] = useState(() =>
		sourceEditor && sourceRevision !== undefined
			? new DraftSession(sourceEditor, snapshot, sourceRevision)
			: undefined,
	);
	useLayoutEffect(() => {
		if (sourceRevision !== undefined) session?.sync(snapshot, sourceRevision);
	}, [session, snapshot, sourceRevision]);
	const store: ObservableEditor | undefined = editing?.session ?? session;
	const editorState = useSyncExternalStore(
		store?.subscribe ?? noopSubscribe,
		store?.read ?? noState,
	);
	const draft =
		session && editorState?.status !== "applied" ? editorState : undefined;
	const pending = draft?.status === "pending";
	const error = editorState?.diagnostic;
	const { connection, pending: writing } = useStudio(studio);
	const moving = writing?.kind === "history";
	const [form, setForm] = useState<HTMLFormElement | null>(null);
	const lost = connection === "lost";
	const conflict = !!draft && sourceRevision !== draft.revision;
	const [, refreshConsent] = useState(0);
	const consent = sourceEditor?.consent;
	const paused = consent && !consent.authorized;
	const [calls, setCalls] = useState<"idle" | "draft" | "pending">("idle");
	const locked = calls !== "idle" || moving || lost || !!form;
	const guard = useContext(LeaveGuard);
	const dirty = !!draft;
	const blockSwitch = calls === "pending" || pending || moving;
	useLayoutEffect(() => {
		if (calls === "idle" && !dirty && !blockSwitch && !form) return;
		function warn(event: BeforeUnloadEvent) {
			event.preventDefault();
			event.returnValue = true;
		}
		if (guard)
			guard.current = () =>
				!blockSwitch &&
				form?.getAttribute("aria-busy") !== "true" &&
				window.confirm(
					form || calls !== "idle"
						? "Discard the unsaved card edit and switch projects?"
						: "Discard unsaved changes in Code and switch projects?",
				);
		window.addEventListener("beforeunload", warn);
		return () => {
			if (guard) guard.current = null;
			window.removeEventListener("beforeunload", warn);
		};
	}, [calls, dirty, guard, blockSwitch, form]);
	const [composing, setComposing] = useState(false);
	const lastKeystroke = useRef(0);
	function changeDraft(source: string) {
		lastKeystroke.current = Date.now();
		session?.change(source);
	}
	useLayoutEffect(() => {
		if (
			composing ||
			!session ||
			paused ||
			locked ||
			conflict ||
			draft?.status !== "draft"
		)
			return;
		const delay = Math.max(0, lastKeystroke.current + 400 - Date.now());
		const timer = setTimeout(() => void session.apply(), delay);
		return () => clearTimeout(timer);
	}, [session, paused, locked, conflict, draft, composing]);
	const canDraft = !!session;
	const drawer = useId();
	const previewFor = cardResults(
		editing?.state.status === "applied" ? editing.session : undefined,
		editing?.state.revision,
	);
	const [inspect, setInspect] = useState(false);
	const [inspected, setInspected] = useState<string>();
	const [selected, setSelected] = useState<string>();
	const slot = useContext(StatusSlot);
	const current =
		snapshot.steps.find((s) => s.id === (inspected ?? selected)) ??
		snapshot.steps[0];

	const inspectedResult = !lost && !dirty && current && previewFor(current);
	const [request, setRequest] = useState<{ id: string }>();
	const [panel, setPanel] = useState<"Code" | "Logs" | null>(
		editing ? "Code" : null,
	);
	const status = editorState?.status;
	const addTrigger = useRef<HTMLButtonElement>(null);
	return (
		<>
			<WorkflowCanvas
				onCalls={setCalls}
				onForm={canDraft ? setForm : undefined}
				nodes={snapshot.steps.map((source) => ({
					id: source.id,
					name: source.name,
					bindings: source.bindings,
					kind: source.result.kind,
					preview: previewFor(source),
					source,
				}))}
				session={studio}
				engine={editing?.session}
				active={active}
				status={status}
				drafted={dirty}
				pendingStepId={editing?.state.pendingStepId}
				addTrigger={addTrigger}
				selected={selected}
				onInspect={setInspected}
				onSelect={
					editorState
						? (id) => {
								setSelected(id);
								setRequest({ id });
								setPanel("Code");
							}
						: undefined
				}
				tools={
					<button
						type="button"
						aria-pressed={inspect}
						onClick={() => setInspect(!inspect)}
					>
						Inspector
					</button>
				}
				inspector={
					inspect &&
					current && (
						<aside aria-label="Inspector" className="inspector">
							<h2>{current.name}</h2>
							<code>{current.expression}</code>
							{current.blocked ? (
								<p>Missing input</p>
							) : !inspectedResult ? (
								<p>Result unavailable</p>
							) : inspectedResult.kind === "scalar" ? (
								<p>{inspectedResult.value}</p>
							) : (
								<>
									<p>{inspectedResult.rowCount} rows</p>
									{inspectedResult.columns.map((column, i) => {
										const p =
											inspectedResult.kind === "table"
												? inspectedResult.profiles[i]
												: undefined;
										return (
											p && (
												<div key={column.id}>
													<strong>{column.label}</strong>
													<p>
														{p.distinct} distinct · {p.missing} missing
													</p>
													{p.mean !== null && (
														<p>
															Mean {p.mean} · Min {p.minimum} · Max {p.maximum}
														</p>
													)}
												</div>
											)
										);
									})}
								</>
							)}
						</aside>
					)
				}
			/>
			<div className="work-drawer">
				<div className="flex flex-wrap items-center gap-1 px-3 py-1">
					{(["Code", "Logs"] as const).map((name) => (
						<DisclosureButton
							label={name}
							key={name}
							expanded={panel === name}
							controls={drawer}
							onToggle={() => setPanel(panel === name ? null : name)}
						>
							{name === "Code" ? <CodeXml size={15} /> : <Terminal size={15} />}
							{name}
						</DisclosureButton>
					))}
					{paused && dirty && !lost && (
						<button
							type="button"
							className="disclosure"
							onClick={() => {
								if (consent.authorize()) {
									lastKeystroke.current = Date.now();
									refreshConsent((n) => n + 1);
								}
							}}
						>
							Enable live editing
						</button>
					)}
					{canDraft && (panel === "Code" || dirty) && (
						<span role="status" className="text-muted text-sm">
							{lost
								? "Disconnected"
								: paused
									? "Live editing paused"
									: pending
										? "Updating…"
										: conflict
											? "Project changed. Copy your draft before pressing Esc."
											: error
												? "Stale results · Esc to restore"
												: dirty
													? "Updating…"
													: "Live"}
						</span>
					)}
					{editing &&
						slot &&
						createPortal(
							status === "applied" ? (
								<>
									<span className="live-dot" />
									Live
								</>
							) : status === "invalid" ? (
								"Stale results · Esc to restore"
							) : (
								"Evaluating"
							),
							slot,
						)}
				</div>
				{error && (
					<p
						role="alert"
						className="bg-amber-50 px-5 py-2 text-sm text-amber-950"
					>
						{error}
					</p>
				)}
				<div
					id={drawer}
					hidden={panel === null}
					className="max-h-[35dvh] overflow-auto border-t border-line px-5 py-4 text-sm leading-6"
				>
					{editorState && (
						<div
							hidden={panel !== "Code"}
							onCompositionStartCapture={() => setComposing(true)}
							onCompositionEndCapture={() => {
								lastKeystroke.current = Date.now();
								setComposing(false);
							}}
						>
							<EditorBoundary>
								<Suspense fallback="Opening editor…">
									<SourceEditor
										selected={selected}
										consume={setRequest}
										session={editing?.session}
										onDraft={changeDraft}
										onRestore={
											dirty && !lost ? () => session?.discard() : undefined
										}
										locked={calls !== "idle" || (!!canDraft && locked)}
										formOpen={canDraft ? !!form : undefined}
										request={request}
										onSelect={setSelected}
										state={editorState}
									/>
								</Suspense>
							</EditorBoundary>
						</div>
					)}
					{panel === "Logs" ? (
						<pre>{(editing?.state.logs ?? snapshot.logs).join("\n")}</pre>
					) : (
						!editorState && <ReadOnlyCode snapshot={snapshot} />
					)}
				</div>
			</div>
		</>
	);
}
