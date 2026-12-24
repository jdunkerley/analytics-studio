import {
	createStudioSession,
	readOnlySession,
	type StudioSession,
	sourceSession,
	type WorkflowClient,
	type WorkflowSession,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { connectEnso } from "@/enso-session";
import {
	ActiveProvider,
	ProjectSlot,
	StructuredExample,
} from "@/features/shell/shell";
import type { Project, Provider } from "@/projects";
import { AsyncComponents, type RemotePicker } from "./add-step";
import { ProjectBar } from "./project-bar";
import { StructuredProject } from "./structured-project";
import { useOpenSession, useStudio } from "./studio";
import { ReadOnlyCode, Workflow } from "./workflow";

/** A Bike project. The engine still serves Code, files, pickers, wires and menus beside
 * its session. Closing the session closes the engine. */
export interface BikeProject {
	readonly engine: WorkflowSession;
	readonly session: StudioSession;
}
export function bikeProject(engine: WorkflowSession): BikeProject {
	try {
		return { engine, session: createStudioSession(sourceSession(engine)) };
	} catch (cause) {
		// An engine without graph editing cannot be shown. Nobody else would close it.
		engine.close();
		throw Error("Could not open this project for editing.", { cause });
	}
}
export function Live({
	project: { engine, session },
	active,
}: {
	project: BikeProject;
	active?: boolean;
}) {
	const state = useSyncExternalStore(engine.subscribe, engine.read);
	return (
		<Workflow
			session={session}
			active={active}
			snapshot={state.snapshot}
			editing={{ session: engine, state }}
		/>
	);
}
const example = (snapshot: WorkflowSnapshot) =>
	readOnlySession(crypto.randomUUID(), snapshot);

interface Connection {
	readonly project: Project;
	readonly session: StudioSession;
}
function Connected({
	connection: { project, session },
	label,
}: {
	connection: Connection;
	label: string;
}) {
	const state = useSyncExternalStore(project.subscribe, project.read);
	const lost = useStudio(session).connection === "lost";
	const graph = project.readGraph();
	const picker = useMemo<RemotePicker>(
		() => ({
			graph,
			discovery: project.discovery,
			// A wire confirmed here counts as this session's edit while it runs.
			writer: {
				previewGraphEdit: (edit) => project.previewGraphEdit(edit),
				commitGraphEdit: (edit) => session.commit(edit),
			},
		}),
		[project, session, graph],
	);
	const code = useMemo(
		() => ({
			applySource: project.applySource,
			// Cards hear about consent from the session, however it was given.
			consent: {
				get authorized() {
					return session.read().authorized === true;
				},
				authorize: () => session.consent?.authorize() === true,
			},
		}),
		[project, session],
	);
	return (
		<>
			{lost && (
				<p role="alert" className="px-5 py-2">
					Connection lost. Results are stale. Switch projects in File and reopen{" "}
					{label} to reconnect.
				</p>
			)}
			<AsyncComponents.Provider value={picker}>
				<Workflow
					session={session}
					snapshot={state.snapshot}
					sourceEditor={graph.capabilities.editSource ? code : undefined}
					sourceRevision={state.revision}
				/>
			</AsyncComponents.Provider>
		</>
	);
}
function ProjectView({ provider }: { provider: Provider }) {
	const [active, setActive] = useState<Connection>();
	const [error, setError] = useState<string>();
	const [attempt, retry] = useState(1);
	// A later cleanup would leave the session open after its canvas has gone.
	useLayoutEffect(() => {
		if (!attempt) return;
		let disposed = false;
		let close: (() => void) | undefined;
		setActive(undefined);
		setError(undefined);
		queueMicrotask(async () => {
			if (disposed) return;
			try {
				const { project, open } = connectEnso(provider);
				// Leaving while it opens has to release the project at once, so that it can
				// be opened again.
				close = project.close;
				const session = createStudioSession(await open());
				close = session.close;
				if (disposed) session.close();
				else setActive({ project, session });
			} catch (error) {
				if (!disposed)
					setError(
						error instanceof Error ? error.message : "Could not open project.",
					);
			}
		});
		return () => {
			disposed = true;
			close?.();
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
		<Connected connection={active} label={provider.label} />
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
	const viewed = useOpenSession(original, example);
	const [bike, setBike] = useState<BikeProject>();
	const [recovery, setRecovery] = useState<string>();
	const stored = useRef<string | null>(null);
	const active = useRef<BikeProject | undefined>(undefined);
	const [generation, setGeneration] = useState(0);
	function replace(engine: WorkflowSession) {
		const next = bikeProject(engine);
		setRecovery(undefined);
		active.current?.session.close();
		active.current = next;
		setBike(next);
		setGeneration((n) => n + 1);
	}
	const [failure, setFailure] = useState<string>();
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (editable) setAttempt((current) => current || 1);
	}, [editable]);
	useLayoutEffect(() => {
		if (!attempt) return;
		let disposed = false;
		async function load() {
			let reason = "Could not start DuckDB.";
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
					reason = "Could not open this project for editing.";
					active.current = bikeProject(first);
					setBike(active.current);
				}
			} catch {
				if (!disposed) setFailure(reason);
			}
		}
		setFailure(undefined);
		void load();
		return () => {
			disposed = true;
			active.current?.session.close();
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
				{viewed && <Workflow session={viewed} snapshot={original} />}
			</div>
			<div className={editable ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
				{bike ? (
					<div key={generation} className="flex min-h-0 flex-1 flex-col">
						{bike.engine.files &&
							menu &&
							createPortal(
								<div hidden={structured}>
									<ProjectBar
										session={bike.engine}
										files={bike.engine.files}
										recovery={recovery}
										stored={stored}
										replaced={generation > 0}
										replace={replace}
									/>
								</div>,
								menu,
							)}
						{recovery === undefined ? (
							<Live project={bike} active={editable} />
						) : (
							<p className="p-6 text-muted">
								{recovery
									? "Use Open Project to reconnect Stations, or start a new project."
									: "Could not restore the local project. Open another project or start a new one."}
							</p>
						)}
					</div>
				) : failure ? (
					<div role="alert" className="p-5">
						{failure}{" "}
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
