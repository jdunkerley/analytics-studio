import type { PreparedProject, StudioSession } from "@analytics-studio/sdk";
import type { StudioProvider } from "@/studio-providers";

/** A project on show. */
export interface OpenProject {
	readonly session: StudioSession;
	/** What the browser holds for this project, as far as this page knows. Null means nothing,
	 * and undefined that it could not be asked. Only text that is still the same may be
	 * replaced. */
	readonly stored: {
		current: string | null | undefined;
		/** Text that this page came upon later, and that the user agreed to replace. */
		agreed?: string | null;
	};
	/** How often another project was opened in its place. */
	readonly replaced: number;
	/** The browser holds a project that could not be opened, so nothing is saved until the user
	 * replaces it. Without a `project` the stored text cannot be read. */
	readonly recovery?: {
		readonly project?: PreparedProject;
		/** The project that opened instead is empty, so the user can work in it meanwhile. A
		 * sample is not shown, because it could be taken for the work that was saved. */
		readonly usable?: boolean;
	};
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
	} catch {
		stored.current = undefined;
	}
	if (typeof stored.current !== "string") return opened;
	try {
		const project = files.prepare(stored.current);
		if (project.missingInput) return { ...opened, recovery: { project } };
		if (files.serialize() === stored.current) return opened;
		const restored = await project.open();
		session.close();
		return { ...opened, session: restored };
	} catch {
		const usable = !session.read().graph.nodes.length;
		return { ...opened, recovery: { usable } };
	}
}
