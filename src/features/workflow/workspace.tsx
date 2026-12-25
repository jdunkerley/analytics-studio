import type { StudioSession } from "@analytics-studio/sdk";
import {
	type ReactNode,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import {
	ActiveProvider,
	EditSlot,
	FileSlot,
	focusMenu,
	LeaveGuard,
} from "@/features/shell/shell";
import type { StudioProvider } from "@/studio-providers";
import { type OpenProject, openProject } from "./open-project";
import { ProjectBar } from "./project-bar";
import { useStudio } from "./studio";
import { nothingFocused } from "./window-focus";
import { ReadOnlyCode, Workflow } from "./workflow";

/** The place of one project. While another project covers it, it has none in the menus and
 * no say in leaving. */
function Place({ shown, children }: { shown: boolean; children: ReactNode }) {
	const file = useContext(FileSlot);
	const edit = useContext(EditSlot);
	const guard = useContext(LeaveGuard);
	return (
		<FileSlot.Provider value={shown ? file : null}>
			<EditSlot.Provider value={shown ? edit : null}>
				<LeaveGuard.Provider value={shown ? guard : null}>
					<div hidden={!shown} className="flex min-h-0 flex-1 flex-col">
						{children}
					</div>
				</LeaveGuard.Provider>
			</EditSlot.Provider>
		</FileSlot.Provider>
	);
}
function ConnectionLost({
	session,
	label,
}: {
	session: StudioSession;
	label: string;
}) {
	return (
		useStudio(session).connection === "lost" && (
			<p role="alert" className="px-5 py-2">
				Connection lost. Results are stale. Switch projects in File and reopen{" "}
				{label} to reconnect.
			</p>
		)
	);
}
function OpenFailed({
	provider,
	reason,
	retry,
}: {
	provider: StudioProvider;
	reason: string;
	retry: () => void;
}) {
	const saved = provider.lastConfirmed?.();
	return (
		<div className="min-h-0 flex-1 overflow-auto p-5">
			<p role="alert">
				{reason}{" "}
				<button type="button" className="disclosure" onClick={retry}>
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
/** Says that a saved project could not be opened, in its place or above an empty one. */
function Recovery({
	project: { session, recovery },
}: {
	project: OpenProject;
}) {
	const missing = recovery?.project?.missingInput;
	const create = session.files?.create;
	if (recovery?.usable)
		return (
			<p role="alert" className="px-5 py-2">
				Could not restore the local project. Changes are not saved. Open another
				project{create ? " or start a new one" : ""} to resume saving.
			</p>
		);
	return (
		<p className="p-6 text-muted">
			{missing
				? `Use Open Project to reconnect ${missing}${create ? ", or start a new project" : ""}.`
				: `Could not restore the local project. Open another project${create ? " or start a new one" : ""}.`}
		</p>
	);
}
/** Opens a project, shows it, and closes it when it goes. */
function ProjectView({
	provider,
	shown,
}: {
	provider: StudioProvider;
	shown: boolean;
}) {
	const [project, setProject] = useState<OpenProject>();
	const [failure, setFailure] = useState<string>();
	const [attempt, retry] = useState(0);
	const current = useRef<StudioSession>(undefined);
	// A later cleanup would leave the session open after its canvas has gone.
	useLayoutEffect(() => {
		void attempt;
		// Leaving while it opens has to release the project at once, so that it can be
		// opened again.
		const opening = new AbortController();
		const { signal } = opening;
		setProject(undefined);
		setFailure(undefined);
		queueMicrotask(async () => {
			if (signal.aborted) return;
			try {
				const opened = await openProject(provider, signal);
				if (signal.aborted) return opened.session.close();
				current.current = opened.session;
				// A project that is there at once is also drawn at once, before the browser can
				// show that it opens.
				flushSync(() => setProject(opened));
			} catch (error) {
				if (!signal.aborted)
					setFailure(
						error instanceof Error ? error.message : "Could not open project.",
					);
			}
		});
		return () => {
			opening.abort();
			current.current?.close();
			current.current = undefined;
		};
	}, [provider, attempt]);
	function replace(session: StudioSession) {
		current.current?.close();
		current.current = session;
		setProject(
			(before) =>
				before && {
					stored: before.stored,
					replaced: before.replaced + 1,
					session,
				},
		);
	}
	const file = useContext(FileSlot);
	const replaced = project?.replaced;
	// The dialog that replaced the project has gone, and the focus with it. An empty canvas
	// takes the focus before this runs.
	useLayoutEffect(() => {
		if (replaced && nothingFocused()) focusMenu(file);
	}, [replaced, file]);
	return (
		<Place shown={shown}>
			{failure !== undefined ? (
				<OpenFailed
					provider={provider}
					reason={failure}
					retry={() => retry((n) => n + 1)}
				/>
			) : project ? (
				<>
					<ProjectBar project={project} replace={replace} />
					<ConnectionLost session={project.session} label={provider.label} />
					{project.recovery && <Recovery project={project} />}
					{(!project.recovery || project.recovery.usable) && (
						<Workflow key={project.replaced} session={project.session} />
					)}
				</>
			) : (
				<p role="status" className="p-5 text-muted">
					{provider.opening ?? `Opening ${provider.label}…`}
				</p>
			)}
		</Place>
	);
}

/** Shows the project that is chosen in File. Projects that stay loaded are kept behind it
 * once they have been opened. */
export function Workspace() {
	const active = useContext(ActiveProvider);
	const [opened, setOpened] = useState<readonly StudioProvider[]>([]);
	if (active && !opened.includes(active)) setOpened([...opened, active]);
	return opened
		.filter((provider) => provider === active || provider.stays)
		.map((provider) => (
			<ProjectView
				key={provider.label}
				provider={provider}
				shown={provider === active}
			/>
		));
}
