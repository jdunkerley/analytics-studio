import type {
	Rename,
	SessionState,
	SourceDraft,
	SourceDrafts,
	StudioSession,
} from "@analytics-studio/sdk";
import { useLayoutEffect, useRef, useState } from "react";
import { useStudio } from "./studio";

const question = (renames: readonly Rename[]) =>
	[
		"Reuse step names?",
		...renames.map(
			({ from, to }) => `${from ?? "(new)"} → ${to ?? "(removed)"}`,
		),
	].join("\n");
/** Run the draft. The user approves names that would move to other steps, and only the
 * ones on show. */
async function run(source: SourceDrafts) {
	let result = await source.submit();
	while (result.status === "confirm") {
		if (!window.confirm(question(result.renames))) return source.discard();
		result = await source.submit({ confirmRenames: result.renames });
	}
}

/** Whether a conflict has none of the user's text left. The draft is what the document
 * already holds, because a discard could not clear it or the project caught up with it. */
export const nothingToKeep = ({
	draft,
	document,
}: Pick<SessionState, "draft" | "document">) =>
	draft?.status === "conflict" && draft.source === document?.source;

/** How Code differs from what the canvas shows, if it does. */
export function codeStatus({
	connection,
	authorized,
	document,
	draft,
	pending,
}: SessionState) {
	if (connection !== "open") return "Disconnected";
	if (authorized === false) return "Live editing paused";
	switch (draft?.status) {
		case "conflict":
			if (!nothingToKeep({ draft, document }))
				return "Project changed. Copy your draft before pressing Esc.";
			// A conflict that a discard cannot clear says below what to do instead.
			return draft.diagnostic
				? "Project changed"
				: "Project changed · Esc to continue";
		case "invalid":
			return "Stale results · Esc to restore";
		case "editing":
		case "pending":
			return "Updating…";
	}
	return pending ? "Updating…" : "Live";
}

/** Submit Code once the user pauses for as long as the project asks. This follows
 * `state.draft` and not the answer to a submission, because newer text can be left over.
 * `locked` holds back everything while the canvas is being edited. */
export function useCode(session: StudioSession, locked: boolean) {
	const { source, consent } = session;
	const { draft, connection, authorized } = useStudio(session);
	const [composing, compose] = useState(false);
	const typedAt = useRef(0);
	const [, answered] = useState(0);
	/** The latest submission, until it is answered. */
	const asked = useRef<SourceDraft>(undefined);
	/** A draft that stays as it was after an answer would get the same one again. */
	const tried = useRef<SourceDraft>(undefined);
	const ready =
		draft?.status === "editing" &&
		connection === "open" &&
		authorized !== false &&
		!locked &&
		!composing;
	useLayoutEffect(() => {
		if (
			!source ||
			!ready ||
			draft === tried.current ||
			// A question about reused names leaves its text as a draft.
			draft.source === asked.current?.source
		)
			return;
		function submit(source: SourceDrafts, mine: SourceDraft) {
			tried.current = asked.current = mine;
			void run(source).finally(() => {
				if (asked.current !== mine) return;
				asked.current = undefined;
				// The same text can have been typed again meanwhile.
				answered((n) => n + 1);
			});
		}
		const delay = typedAt.current + source.submitDelay - Date.now();
		if (delay <= 0) return submit(source, draft);
		const timer = setTimeout(() => submit(source, draft), delay);
		return () => clearTimeout(timer);
	});
	return {
		change(text: string) {
			typedAt.current = Date.now();
			source?.change(text);
		},
		/** Text that is still being composed, as with an input method, never runs. */
		compose(composing: boolean) {
			typedAt.current = Date.now();
			compose(composing);
		},
		/** Ask for permission to run Code, if there is any that waits for it. */
		enable:
			consent && draft && authorized === false && connection === "open"
				? () => {
						if (consent.authorize()) typedAt.current = Date.now();
					}
				: undefined,
	};
}
