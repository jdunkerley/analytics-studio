import {
	canEdit,
	type StudioSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	Component,
	lazy,
	type ReactNode,
	Suspense,
	useContext,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { LeaveGuard } from "@/features/shell/shell";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, Terminal } from "@/ui/icons";
import { sessionCards } from "./cards";
import { Inspector } from "./inspector";
import { useStudio } from "./studio";
import { highlights } from "./syntax";
import { codeStatus, nothingToKeep, useCode } from "./use-code";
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

/** The canvas, Code, Logs and Inspector of an open session. */
export function Workflow({
	session,
	showCode = false,
	loading = false,
	onUnsaved,
}: {
	session: StudioSession;
	/** Start with Code open. */
	showCode?: boolean;
	/** A file loads, so nothing can be used. Structured has this until slice 11 of
	 * docs/superpowers/specs/2026-12-23-studio-session-design.md, and `onUnsaved` too. */
	loading?: boolean;
	/** Hears whether there is work that is not confirmed. */
	onUnsaved?: (unsaved: boolean) => void;
}) {
	const state = useStudio(session);
	const { graph, document, results, diagnostics, draft, pending } = state;
	const cards = useMemo(
		() => sessionCards({ graph, document, results, diagnostics }),
		[graph, document, results, diagnostics],
	);
	const lost = state.connection === "lost";
	const stale = !canEdit(state);
	const editable = state.capabilities.code === "draft";
	const [form, setForm] = useState<HTMLFormElement | null>(null);
	const [calls, setCalls] = useState<"idle" | "draft" | "pending">("idle");
	const locked = calls !== "idle" || !!pending || lost || !!form;
	const code = useCode(session, locked);
	const guard = useContext(LeaveGuard);
	const lostDraft = nothingToKeep(state) ? undefined : draft;
	/** What the user would lose by leaving, in words. */
	const work = [
		(form || calls !== "idle") && "the unsaved card edit",
		lostDraft && "unsaved changes in Code",
	]
		.filter(Boolean)
		.join(" and ");
	const running =
		calls === "pending" || !!pending || lostDraft?.status === "pending";
	const unsaved = running || !!work;
	const [discards, restartCanvas] = useState(0);
	useLayoutEffect(() => {
		onUnsaved?.(unsaved);
	}, [unsaved, onUnsaved]);
	// One rule for leaving any project. A project that stays loaded behind another one gives
	// up the same work as one that closes, so nothing unconfirmed is left out of sight.
	useLayoutEffect(() => {
		if (!unsaved) return;
		function warn(event: BeforeUnloadEvent) {
			event.preventDefault();
			event.returnValue = true;
		}
		if (guard)
			guard.current = () => {
				if (running) return false;
				if (!window.confirm(`Discard ${work} and switch projects?`))
					return false;
				session.discard();
				// Text in an open field, or typed and not submitted, is only on the canvas.
				restartCanvas((n) => n + 1);
				return true;
			};
		window.addEventListener("beforeunload", warn);
		return () => {
			if (guard) guard.current = null;
			window.removeEventListener("beforeunload", warn);
		};
	}, [unsaved, running, work, guard, session]);
	const drawer = useId();
	const [inspect, setInspect] = useState(false);
	const [inspected, setInspected] = useState<string>();
	const [selected, setSelected] = useState<string>();
	const current =
		cards.find((c) => c.id === (inspected ?? selected)) ?? cards[0];
	const [request, setRequest] = useState<{ id: string }>();
	const [panel, setPanel] = useState<"Code" | "Logs" | null>(
		showCode ? "Code" : null,
	);
	const { code: access, execution } = state.capabilities;
	const hasCode = access !== "none";
	/** A project without Code that runs nothing has nothing to show below the canvas. */
	const panels = [
		...(hasCode ? (["Code"] as const) : []),
		...(hasCode || execution ? (["Logs"] as const) : []),
	];
	const addTrigger = useRef<HTMLButtonElement>(null);
	const status = editable && codeStatus(state);
	return (
		<>
			<WorkflowCanvas
				key={discards}
				locked={loading}
				onCalls={setCalls}
				onForm={setForm}
				nodes={cards}
				session={session}
				addTrigger={addTrigger}
				selected={selected}
				onInspect={setInspected}
				onSelect={
					editable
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
					current && <Inspector card={current} state={state} stale={stale} />
				}
			/>
			{panels.length > 0 && (
				<div className="work-drawer">
					<div className="flex flex-wrap items-center gap-1 px-3 py-1">
						{panels.map((name) => (
							<DisclosureButton
								label={name}
								key={name}
								expanded={panel === name}
								controls={drawer}
								onToggle={() => setPanel(panel === name ? null : name)}
							>
								{name === "Code" ? (
									<CodeXml size={15} />
								) : (
									<Terminal size={15} />
								)}
								{name}
							</DisclosureButton>
						))}
						{code.enable && (
							<button
								type="button"
								className="disclosure"
								onClick={code.enable}
							>
								Enable live editing
							</button>
						)}
						{status && (
							<span
								role="status"
								className="flex items-center gap-2 text-muted text-sm"
							>
								{status === "Live" && <span className="live-dot" />}
								{status}
							</span>
						)}
					</div>
					{draft?.diagnostic && (
						<p
							role="alert"
							className="bg-amber-50 px-5 py-2 text-sm text-amber-950"
						>
							{draft.diagnostic}
						</p>
					)}
					<div
						id={drawer}
						hidden={panel === null}
						className="max-h-[35dvh] overflow-auto border-t border-line px-5 py-4 text-sm leading-6"
					>
						{editable && (
							<div hidden={panel !== "Code"}>
								<EditorBoundary>
									<Suspense fallback="Opening editor…">
										<SourceEditor
											session={session}
											change={code.change}
											compose={code.compose}
											locked={locked}
											formOpen={!!form}
											selected={selected}
											consume={setRequest}
											request={request}
											onSelect={setSelected}
										/>
									</Suspense>
								</EditorBoundary>
							</div>
						)}
						{panel === "Logs" ? (
							<pre>{state.logs.join("\n")}</pre>
						) : (
							!editable && document && <ReadOnlyCode snapshot={document} />
						)}
					</div>
				</div>
			)}
		</>
	);
}
