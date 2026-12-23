import type {
	WorkflowClient,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
	ActiveProvider,
	ProjectSlot,
	StructuredExample,
} from "@/features/shell/shell";
import type { Project, Provider } from "@/projects";
import { AsyncComponents, Disconnected, type RemotePicker } from "./add-step";
import { ProjectBar } from "./project-bar";
import { StructuredProject } from "./structured-project";
import { ReadOnlyCode, Workflow } from "./workflow";

export function Live({ session }: { session: WorkflowSession }) {
	const state = useSyncExternalStore(session.subscribe, session.read);
	return <Workflow snapshot={state.snapshot} editing={{ session, state }} />;
}

function Connected({
	project,
	lost,
	label,
}: {
	project: Project;
	lost: boolean;
	label: string;
}) {
	const state = useSyncExternalStore(project.subscribe, project.read);
	const graph = project.readGraph();
	const picker = useMemo<RemotePicker>(
		() => ({
			graph,
			discovery: project.discovery,
			writer: project,
			history: {
				historyPosition: project.historyPosition,
				canUndo: project.canUndo,
				canRedo: project.canRedo,
				undo: () => project.history("undo"),
				redo: () => project.history("redo"),
			},
		}),
		[project, graph],
	);
	return (
		<Disconnected.Provider value={lost}>
			{lost && (
				<p role="alert" className="px-5 py-2">
					Connection lost. Results are stale. Switch projects in File and reopen{" "}
					{label} to reconnect.
				</p>
			)}
			<AsyncComponents.Provider value={picker}>
				<Workflow
					snapshot={state.snapshot}
					sourceEditor={graph.capabilities.editSource ? project : undefined}
					sourceRevision={state.revision}
				/>
			</AsyncComponents.Provider>
		</Disconnected.Provider>
	);
}
function ProjectView({ provider }: { provider: Provider }) {
	const [active, setActive] = useState<Project>();
	const [lost, setLost] = useState(false);
	const [error, setError] = useState<string>();
	const [attempt, retry] = useState(1);
	useEffect(() => {
		if (!attempt) return;
		let disposed = false;
		let project: ReturnType<Provider["connect"]> | undefined;
		setActive(undefined);
		setError(undefined);
		queueMicrotask(async () => {
			if (disposed) return;
			try {
				setLost(false);
				project = provider.connect(() => {
					if (!disposed) setLost(true);
				});
				const current = project;
				await current.readWorkflow();
				if (!disposed) setActive(current);
			} catch (error) {
				if (!disposed)
					setError(
						error instanceof Error ? error.message : "Could not open project.",
					);
			}
		});
		return () => {
			disposed = true;
			project?.close();
		};
	}, [provider, attempt]);
	if (error) {
		const saved = provider.lastConfirmed?.();
		return (
			<div className="min-h-0 flex-1 overflow-auto p-5">
				<p role="alert">
					{error}{" "}
					<button
						type="button"
						className="disclosure"
						onClick={() => retry((n) => n + 1)}
					>
						Retry
					</button>
				</p>
				{saved && (
					<section aria-label="Last saved Code" className="pt-5">
						<p className="text-muted">
							Your last saved Code. Copy anything you need before you retry or
							reload the page.
						</p>
						<div className="expression font-mono overflow-auto">
							<ReadOnlyCode snapshot={saved} />
						</div>
					</section>
				)}
			</div>
		);
	}
	return active ? (
		<Connected project={active} label={provider.label} lost={lost} />
	) : (
		<p role="status" className="p-5 text-muted">
			Opening {provider.label}…
		</p>
	);
}

export function Workspace({
	editable,
	original,
	client,
}: {
	editable: boolean;
	original: WorkflowSnapshot;
	client: WorkflowClient;
}) {
	const menu = useContext(ProjectSlot);
	const provider = useContext(ActiveProvider);
	const structured = useContext(StructuredExample);
	const [opened, setOpened] = useState(structured);
	useEffect(() => {
		if (structured) setOpened(true);
	}, [structured]);
	const [session, setSession] = useState<WorkflowSession>();
	const [recovery, setRecovery] = useState<string>();
	const stored = useRef<string | null>(null);
	const active = useRef<WorkflowSession | undefined>(undefined);
	const [generation, setGeneration] = useState(0);
	function replace(next: WorkflowSession) {
		setRecovery(undefined);
		active.current?.close();
		active.current = next;
		setSession(next);
		setGeneration((n) => n + 1);
	}
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (editable) setAttempt((current) => current || 1);
	}, [editable]);
	useEffect(() => {
		if (!attempt) return;
		let disposed = false;
		async function load() {
			try {
				if (!client.openSession) throw new Error("Editing unavailable");
				let first = await client.openSession();
				try {
					const saved = localStorage.getItem("studio.current");
					stored.current = saved;
					if (saved && first.files) {
						const project = first.files.prepare(saved);
						if (project.missingInput) {
							if (!disposed) setRecovery(saved);
						} else if (
							first.files.serialize(first.read().source, false) !== saved
						) {
							const restored = await project.open();
							first.close();
							first = restored;
						}
					}
				} catch {
					if (!disposed && stored.current !== null) setRecovery("");
				}
				if (disposed) first.close();
				else {
					active.current = first;
					setSession(first);
				}
			} catch {
				if (!disposed) setFailed(true);
			}
		}
		setFailed(false);
		void load();
		return () => {
			disposed = true;
			active.current?.close();
			active.current = undefined;
		};
	}, [client, attempt]);
	return (
		<>
			{(structured || opened) && <StructuredProject active={structured} />}
			{provider && <ProjectView key={provider.label} provider={provider} />}
			<div
				className={
					editable || structured || provider
						? "hidden"
						: "flex min-h-0 flex-1 flex-col"
				}
			>
				<Workflow snapshot={original} />
			</div>
			<div className={editable ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
				{session ? (
					<div key={generation} className="flex min-h-0 flex-1 flex-col">
						{session.files &&
							menu &&
							createPortal(
								<div hidden={structured}>
									<ProjectBar
										session={session}
										files={session.files}
										recovery={recovery}
										stored={stored}
										replaced={generation > 0}
										replace={replace}
									/>
								</div>,
								menu,
							)}
						{recovery === undefined ? (
							<Live session={session} />
						) : (
							<p className="p-6 text-muted">
								{recovery
									? "Use Open Project to reconnect Stations, or start a new project."
									: "Could not restore the local project. Open another project or start a new one."}
							</p>
						)}
					</div>
				) : failed ? (
					<div role="alert" className="p-5">
						Could not start DuckDB.{" "}
						<button
							type="button"
							className="disclosure"
							onClick={() => setAttempt(attempt + 1)}
						>
							Retry
						</button>
					</div>
				) : (
					<p role="status" className="p-5 text-muted">
						Starting DuckDB and loading stations…
					</p>
				)}
			</div>
		</>
	);
}
