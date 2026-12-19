import type {
	SessionState,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	Component,
	lazy,
	type ReactNode,
	Suspense,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { StepView } from "@/features/workflow/step-view";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, Terminal } from "@/ui/icons";
import { AddStep } from "./add-step";
import { Graph, streamLayout } from "./graph";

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
export function Workflow({
	snapshot,
	editing,
}: {
	snapshot: WorkflowSnapshot;
	editing?: { session: WorkflowSession; state: SessionState };
}) {
	const drawer = useId();
	const [selected, setSelected] = useState<string>();
	const [request, setRequest] = useState<{ id: string }>();
	const [panel, setPanel] = useState<"Code" | "Logs" | null>(
		editing ? "Code" : null,
	);
	const status = editing?.state.status;
	const canvas = useRef<HTMLElement>(null);
	function focusAdded(id: string) {
		requestAnimationFrame(() => {
			if (
				(document.activeElement !== document.body &&
					!document.activeElement?.closest("dialog:not([open])") &&
					document.activeElement !== addTrigger.current) ||
				!addTrigger.current?.disabled
			)
				return;
			canvas.current
				?.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`)
				?.focus();
		});
	}
	const addTrigger = useRef<HTMLButtonElement>(null);
	const lastAppliedCount = useRef(snapshot.steps.length);
	const count = snapshot.steps.length;
	useLayoutEffect(() => {
		if (status !== "applied") return;
		const previous = lastAppliedCount.current;
		lastAppliedCount.current = count;
		if ((!count || !previous) && document.activeElement === document.body)
			addTrigger.current?.focus();
	}, [status, count]);
	const positions = streamLayout(snapshot.steps);
	return (
		<>
			<section
				ref={canvas}
				aria-label="Workflow"
				aria-busy={status === "pending"}
				data-stale={status === "invalid" || status === "pending"}
				className={`canvas min-h-0 flex-1 overflow-auto ${editing ? "" : "read-only"}`}
			>
				{editing && !snapshot.steps.length && (
					<div className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center shadow-sm">
						<h2 className="text-lg font-semibold">Start a workflow</h2>
						<p className="my-3 text-sm text-muted">
							Choose a table or number, then add steps to work with it.
						</p>
						<AddStep
							trigger={addTrigger}
							focusAdded={focusAdded}
							session={editing.session}
							disabled={status !== "applied"}
						/>
					</div>
				)}
				<Graph steps={snapshot.steps}>
					{snapshot.steps.map((step) => (
						<StepView
							position={positions.get(step.id)}
							steps={snapshot.steps}
							stale={status === "invalid" || status === "pending"}
							step={step}
							key={step.id}
							selected={selected === step.id}
							session={
								status === "applied" || editing?.state.pendingStepId === step.id
									? editing?.session
									: undefined
							}
							select={
								step.range && (status === "applied" || status === "draft")
									? () => {
											setSelected(step.id);
											setRequest({ id: step.id });
											setPanel("Code");
										}
									: undefined
							}
						/>
					))}
				</Graph>
			</section>
			<div className="border-t border-line">
				<div className="flex gap-1 px-3 py-1">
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
					{editing && (
						<div className="ml-auto flex items-center gap-3 text-sm">
							{!!snapshot.steps.length && (
								<AddStep
									trigger={addTrigger}
									focusAdded={focusAdded}
									session={editing.session}
									disabled={status !== "applied"}
								/>
							)}
							<button
								className="disclosure disabled:opacity-50"
								type="button"
								disabled={!editing.session.canUndo}
								onClick={() => editing.session.undo()}
							>
								Undo
							</button>
							<button
								className="disclosure disabled:opacity-50"
								type="button"
								disabled={!editing.session.canRedo}
								onClick={() => editing.session.redo()}
							>
								Redo
							</button>
							<span role="status" className="text-muted">
								{status === "pending"
									? "Evaluating · Stale results"
									: status === "invalid"
										? "Invalid draft · Stale results"
										: status === "draft"
											? "Draft"
											: "Applied"}
							</span>
							<button
								type="button"
								className="disclosure disabled:opacity-50"
								disabled={status === "applied"}
								onClick={() => {
									editing.session.discard();
								}}
							>
								Discard
							</button>
							<button
								type="button"
								className="cursor-pointer rounded-md bg-brand px-4 py-1.5 font-medium text-white disabled:opacity-50"
								disabled={status !== "draft"}
								onClick={() => {
									const mapping = editing.session.ambiguousRenames;
									if (
										!mapping.length ||
										window.confirm(
											`Apply these changes and reuse step names?\n${mapping.map((pair) => `${pair.from ?? "(new)"} → ${pair.to ?? "(removed)"}`).join("\n")}`,
										)
									)
										editing.session.apply(true);
								}}
							>
								Apply
							</button>
						</div>
					)}
				</div>
				{editing?.state.diagnostic && (
					<p
						role="alert"
						className="bg-amber-50 px-5 py-2 text-sm text-amber-950"
					>
						{editing.state.diagnostic}
					</p>
				)}
				<div
					id={drawer}
					hidden={panel === null}
					className="max-h-[35dvh] overflow-auto border-t border-line px-5 py-4 text-sm leading-6"
				>
					{editing && (
						<div hidden={panel !== "Code"}>
							<EditorBoundary>
								<Suspense fallback="Opening editor…">
									<SourceEditor
										selected={selected}
										consume={setRequest}
										session={editing.session}
										request={request}
										onSelect={setSelected}
										state={editing.state}
									/>
								</Suspense>
							</EditorBoundary>
						</div>
					)}
					{panel === "Logs" ? (
						<pre>{(editing?.state.logs ?? snapshot.logs).join("\n")}</pre>
					) : (
						!editing && <pre>{snapshot.source}</pre>
					)}
				</div>
			</div>
		</>
	);
}
