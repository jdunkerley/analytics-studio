import type {
	WorkflowClient,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { ProjectSlot, StructuredExample } from "@/features/shell/shell";
import { ProjectBar } from "./project-bar";
import { StructuredProject } from "./structured-project";
import { Workflow } from "./workflow";

export function Live({ session }: { session: WorkflowSession }) {
	const state = useSyncExternalStore(session.subscribe, session.read);
	return <Workflow snapshot={state.snapshot} editing={{ session, state }} />;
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
			<div
				className={
					editable || structured ? "hidden" : "flex min-h-0 flex-1 flex-col"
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
