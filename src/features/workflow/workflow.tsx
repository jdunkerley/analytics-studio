import type {
	Preview,
	SessionState,
	Step,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	Component,
	lazy,
	type ReactNode,
	Suspense,
	useContext,
	useId,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { StatusSlot } from "@/features/shell/shell";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, Terminal } from "@/ui/icons";
import { highlights } from "./syntax";
import { WorkflowCanvas } from "./workflow-canvas";

function ReadOnlyCode({ snapshot }: { snapshot: WorkflowSnapshot }) {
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

export function Workflow({
	snapshot,
	editing,
}: {
	snapshot: WorkflowSnapshot;
	editing?: { session: WorkflowSession; state: SessionState };
}) {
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

	const inspectedResult = current && previewFor(current);
	const [request, setRequest] = useState<{ id: string }>();
	const [panel, setPanel] = useState<"Code" | "Logs" | null>(
		editing ? "Code" : null,
	);
	const status = editing?.state.status;
	const addTrigger = useRef<HTMLButtonElement>(null);
	return (
		<>
			<WorkflowCanvas
				nodes={snapshot.steps.map((source) => ({
					id: source.id,
					name: source.name,
					bindings: source.bindings,
					kind: source.result.kind,
					preview: previewFor(source),
					source,
				}))}
				session={editing?.session}
				status={status}
				pendingStepId={editing?.state.pendingStepId}
				addTrigger={addTrigger}
				selected={selected}
				onInspect={setInspected}
				onSelect={(id) => {
					setSelected(id);
					setRequest({ id });
					setPanel("Code");
				}}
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
						!editing && <ReadOnlyCode snapshot={snapshot} />
					)}
				</div>
			</div>
		</>
	);
}
