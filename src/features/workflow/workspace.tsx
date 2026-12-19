import type {
	WorkflowClient,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ProjectBar } from "./project-bar";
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
	const [session, setSession] = useState<WorkflowSession>();
	const active = useRef<WorkflowSession | undefined>(undefined);
	const [generation, setGeneration] = useState(0);
	function replace(next: WorkflowSession) {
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
				const first = await client.openSession();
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
			<div className={editable ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
				<Workflow snapshot={original} />
			</div>
			<div className={editable ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
				{session ? (
					<div key={generation} className="flex min-h-0 flex-1 flex-col">
						{session.files && (
							<ProjectBar
								session={session}
								files={session.files}
								replace={replace}
							/>
						)}
						<Live session={session} />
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
