import type {
	WorkflowClient,
	WorkflowSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { useEffect, useState, useSyncExternalStore } from "react";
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
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		if (editable) setAttempt((current) => current || 1);
	}, [editable]);
	useEffect(() => {
		if (!attempt) return;
		let disposed = false;
		let active: WorkflowSession | undefined;
		async function load() {
			try {
				if (!client.openSession) throw new Error("Editing unavailable");
				active = await client.openSession();
				if (disposed) active.close();
				else setSession(active);
			} catch {
				if (!disposed) setFailed(true);
			}
		}
		setFailed(false);
		void load();
		return () => {
			disposed = true;
			active?.close();
		};
	}, [client, attempt]);
	return (
		<>
			<div className={editable ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
				<Workflow snapshot={original} />
			</div>
			<div className={editable ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
				{session ? (
					<Live session={session} />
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
