import {
	canEdit,
	type DiscoveryContext,
	DiscoveryCursor,
	type EditPreview,
	type GraphCommand,
	type GraphSnapshot,
	type StudioSession,
} from "@analytics-studio/sdk";
import { useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";
import { useStudio } from "./studio";

type Question = Extract<
	DiscoveryContext,
	{ kind: "actions" | "sources" | "targets" }
>;
export interface MenuChoice {
	readonly label: string;
	readonly command: GraphCommand;
	readonly preview: EditPreview;
}
interface Answer {
	readonly question: string;
	/** The graph that the commands are for. */
	readonly graph: GraphSnapshot;
	readonly choices: readonly MenuChoice[];
	readonly error?: string;
}
/** What a card or an input offers while its menu is open. Without a question there is no
 * query. Older choices stay in sight until those for the current graph replace them.
 * `loading` is what to say until the first answer. */
export function useChoices(
	session: StudioSession,
	context: Question | undefined,
	loading: string,
) {
	const state = useStudio(session);
	const { graph } = state;
	const editable = canEdit(state);
	const question = context && JSON.stringify(context);
	const [answer, settle] = useState<Answer>();
	useEffect(() => {
		if (!question || !editable) return;
		const cursor = new DiscoveryCursor(session, () => session.read().graph);
		async function ask(question: string) {
			let next: Answer = { question, graph, choices: [] };
			try {
				const result = await cursor.query(JSON.parse(question));
				if (!result) return;
				if (result.kind === "actions") next = { ...next, ...result };
				else if (result.kind === "sources" || result.kind === "targets")
					next = {
						...next,
						choices: result.choices.map(({ name, ...choice }) => ({
							...choice,
							label: name,
						})),
					};
				else
					next = {
						...next,
						error:
							result.kind === "unavailable"
								? result.message
								: "Workflow changed. Try again.",
					};
			} catch (reason) {
				const error =
					reason instanceof Error ? reason.message : "Choices unavailable.";
				next = { ...next, error };
			}
			// An answer that is there at once is also drawn at once.
			flushSync(() => settle(next));
		}
		void ask(question);
		return () => cursor.cancel();
	}, [session, graph, question, editable]);
	const current = answer?.question === question ? answer : undefined;
	return {
		answer: current,
		/** Why there are no choices yet, if there will be any. */
		waiting:
			!question || current
				? undefined
				: editable
					? loading
					: "Nothing can be edited right now.",
		/** Whether the choices can be used as they are. */
		ready: editable && current?.graph === graph,
	};
}
export function reasonAgainst(preview: EditPreview) {
	switch (preview.status) {
		case "ready":
			return;
		case "rejected":
			return preview.message;
		case "unchanged":
			return "Already connected.";
		case "conflict":
			return "Workflow changed. Try again.";
	}
}
/** An entry of a menu. It keeps its place and the focus while it cannot be used, so that
 * its reason can be read. `describedBy` names a reason that is shown elsewhere. */
export function MenuEntry({
	label,
	reason,
	describedBy,
	paused = false,
	choose,
}: {
	label: string;
	reason?: string;
	describedBy?: string;
	/** Nothing can be chosen for the moment. */
	paused?: boolean;
	choose: () => void;
}) {
	const id = useId();
	const off = !!reason || !!describedBy;
	return (
		<div>
			<button
				type="button"
				className="disclosure aria-disabled:cursor-default aria-disabled:opacity-50"
				aria-disabled={off || undefined}
				aria-describedby={describedBy ?? (reason && id)}
				onClick={() => {
					if (!off && !paused) choose();
				}}
			>
				{label}
			</button>
			{reason && (
				// As wide a margin as the entry has, below or beside it.
				<small id={id} className="px-[5px] text-muted">
					{reason}
				</small>
			)}
		</div>
	);
}
