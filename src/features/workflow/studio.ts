import type { StudioSession } from "@analytics-studio/sdk";
import { useSyncExternalStore } from "react";

/** The state of a session, for as long as the component shows it. */
export const useStudio = (session: StudioSession) =>
	useSyncExternalStore(session.subscribe, session.read);
