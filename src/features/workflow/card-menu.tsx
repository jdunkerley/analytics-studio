import type { StudioSession } from "@analytics-studio/sdk";
import { type ReactNode, useContext, useId, useRef, useState } from "react";
import { ProblemAlert, useProblem } from "@/ui/problem";
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import { type CardEdits, insertion } from "./graph-edit";
import {
	type MenuChoice,
	MenuEntry,
	reasonAgainst,
	useChoices,
} from "./menu-choices";
import { useStudio } from "./studio";

/** The icon of a card, and the menu that it opens. Without anything to offer it is only
 * an icon. */
export function CardMenu({
	node,
	icon,
	session,
	select,
	edits,
}: {
	node: { readonly id: string; readonly name: string };
	icon: ReactNode;
	session: StudioSession;
	/** Show the card in Code. */
	select?: () => void;
	edits: CardEdits;
}) {
	const { graph, capabilities } = useStudio(session);
	const { open: blocked, reason: unfinished } = useContext(CardForm);
	const paused = useContext(Calls)?.paused;
	const trigger = useRef<HTMLButtonElement>(null);
	/** Empty once the menu has closed or its card has gone. */
	const menu = useRef<HTMLDivElement>(null);
	const hint = useId();
	const [open, show] = useState(false);
	const [problem, report] = useProblem();
	const running = useRef(false);
	const confirmed = graph.nodes.find((n) => n.id === node.id);
	const { bypass, move, delete: remove } = capabilities;
	const actions = !!confirmed && !!(bypass || move || remove);
	const wire = insertion(confirmed, capabilities);
	const { answer, waiting, ready } = useChoices(
		session,
		open && actions ? { kind: "actions", nodeId: node.id } : undefined,
		"Loading actions…",
	);
	if (!select && !actions && !wire) return icon;
	function close() {
		show(false);
		report();
	}
	/** Close from an entry, which goes with the menu. The focus must not go with it. */
	function leave() {
		trigger.current?.focus();
		close();
	}
	async function run({ command }: MenuChoice) {
		if (running.current || !answer) return;
		running.current = true;
		report();
		const done = await edits.act(
			command,
			answer.graph,
			(reason) => {
				if (!menu.current) return false;
				report(reason);
				return true;
			},
			trigger.current,
		);
		running.current = false;
		if (!done || !menu.current) return;
		// The user can have gone on while the edit ran. The canvas repairs a focus that was lost.
		if (menu.current.contains(document.activeElement)) trigger.current?.focus();
		close();
	}
	const entry = (choice: MenuChoice) => (
		<MenuEntry
			key={choice.label}
			label={choice.label}
			reason={unfinished ? undefined : reasonAgainst(choice.preview)}
			describedBy={unfinished && hint}
			paused={blocked || !ready}
			choose={() => void run(choice)}
		/>
	);
	const choices = answer?.choices ?? [];
	const moves = choices.filter((c) => c.command.kind === "move");
	return (
		<fieldset
			aria-label="Step controls"
			className="relative"
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) close();
			}}
			onKeyDown={(e) => {
				if (e.key === "Escape" && open) leave();
			}}
		>
			<button
				type="button"
				ref={trigger}
				className="disclosure text-accent"
				aria-expanded={open}
				// Reading a card in Code needs no edit.
				disabled={blocked && !select && !open}
				data-paused={paused || undefined}
				aria-label={"Actions for " + node.name}
				title="Step actions"
				onClick={() => {
					report();
					show(!open);
				}}
			>
				{icon}
			</button>
			{open && (
				<div
					ref={menu}
					className="step-actions absolute left-0 top-full z-20 w-56 max-h-80 overflow-y-auto rounded-lg border border-line bg-white p-2 text-sm shadow-lg"
				>
					{select && (
						<MenuEntry
							label="Show in Code"
							choose={() => {
								leave();
								select();
							}}
						/>
					)}
					{unfinished && (actions || wire) && (
						<p id={hint} className="px-[5px] text-xs text-muted">
							{unfinished}
						</p>
					)}
					{wire && (
						<MenuEntry
							label={"Insert before " + node.name}
							reason={unfinished ? undefined : wire.reason}
							describedBy={unfinished && hint}
							paused={blocked}
							choose={() => {
								leave();
								if (trigger.current) edits.insert(wire.target, trigger.current);
							}}
						/>
					)}
					{waiting && <p role="status">{waiting}</p>}
					{choices.filter((c) => c.command.kind === "bypass").map(entry)}
					{moves.length > 0 && (
						<>
							<h3 className="px-[5px] pt-1 text-xs text-muted">
								Move {confirmed?.label?.toLowerCase() ?? "step"} to
							</h3>
							{moves.map(entry)}
						</>
					)}
					{choices.filter((c) => c.command.kind === "delete").map(entry)}
					{answer?.error && <p role="alert">{answer.error}</p>}
					<ProblemAlert problem={problem} />
				</div>
			)}
		</fieldset>
	);
}
