import {
	createStudioSession,
	type SessionCore,
	type StudioSession,
} from "@analytics-studio/sdk";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";

export const useStudio = (session: StudioSession) =>
	useSyncExternalStore(session.subscribe, session.read);

/** Keep a session open while the component has this subject, and close it afterwards.
 * There is none during the first render, before anything is painted. */
export function useOpenSession<T>(
	subject: T | undefined,
	open: (subject: T) => SessionCore,
) {
	const [session, setSession] = useState<StudioSession>();
	useLayoutEffect(() => {
		if (subject === undefined) return;
		const opened = createStudioSession(open(subject));
		setSession(opened);
		return () => {
			opened.close();
			setSession(undefined);
		};
	}, [subject, open]);
	return session;
}
