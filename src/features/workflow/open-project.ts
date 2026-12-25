import type { PreparedProject, StudioSession } from "@analytics-studio/sdk";
import type { StudioProvider } from "@/studio-providers";

/** A project on show. */
export interface OpenProject {
	readonly session: StudioSession;
	/** What the browser holds for this project, as far as this page knows. Only text that is
	 * still the same may be replaced. */
	readonly stored: { current: string | null };
	/** How often another project was opened in its place. */
	readonly replaced: number;
	/** The browser holds a project that could not be opened. The session is only there for its
	 * files. Without a `project` the stored text cannot be read. */
	readonly recovery?: { readonly project?: PreparedProject };
}
/** What the host gives to the controls that save, open and replace a project. */
export interface ProjectControls {
	readonly project: OpenProject;
	/** Show another project in its place, and close this one. */
	readonly replace: (next: StudioSession) => void;
	/** There is work on the canvas or in Code that is not confirmed. */
	readonly unsaved: boolean;
	/** Say whether a file is loading, which keeps the canvas from being used. */
	readonly onLoading: (loading: boolean) => void;
}

/** Open a project, with the work that this browser saved for it. The caller closes it. */
export async function openProject(
	provider: StudioProvider,
	signal: AbortSignal,
): Promise<OpenProject> {
	const session = await provider.open(signal);
	const { files } = session;
	const stored: OpenProject["stored"] = { current: null };
	const opened = { session, stored, replaced: 0 };
	if (!files) return opened;
	try {
		stored.current = localStorage.getItem(files.storageKey);
		if (!stored.current) return opened;
		const project = files.prepare(stored.current);
		if (project.missingInput) return { ...opened, recovery: { project } };
		if (files.serialize() === stored.current) return opened;
		const restored = await project.open();
		session.close();
		return { ...opened, session: restored };
	} catch {
		return stored.current === null ? opened : { ...opened, recovery: {} };
	}
}
