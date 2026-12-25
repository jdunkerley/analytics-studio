import type { PortRef, StudioSession } from "@analytics-studio/sdk";
import {
	type Ref,
	useContext,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { ProblemAlert, useProblem } from "@/ui/problem";
import { CardForm } from "./card-form";
import { type CardEdits, insertion } from "./graph-edit";
import {
	type MenuChoice,
	MenuEntry,
	reasonAgainst,
	useChoices,
} from "./menu-choices";
import { useStudio } from "./studio";

/** Opens for an input, beside the control that asked for it. */
export type InputMenuHandle = CardEdits["insert"];

/** What can be done with an input: insert a step on it, swap it with another, or connect
 * it. A canvas has one of these for all its cards. */
export function InputMenu({
	ref,
	session,
	edits,
}: {
	ref: Ref<InputMenuHandle>;
	session: StudioSession;
	edits: Pick<CardEdits, "act" | "insert">;
}) {
	const { graph, capabilities } = useStudio(session);
	const blocked = useContext(CardForm).open;
	const dialog = useRef<HTMLDialogElement>(null);
	const from = useRef<HTMLButtonElement>(null);
	const [target, open] = useState<PortRef>();
	const [swapping, swap] = useState(false);
	const [busy, setBusy] = useState(false);
	const [problem, report] = useProblem();
	useImperativeHandle(
		ref,
		() => (target, trigger) => {
			from.current = trigger;
			swap(false);
			report();
			// A new object also opens an input again whose menu is still closing.
			open({ ...target });
		},
		[report],
	);
	const node = graph.nodes.find((n) => n.id === target?.nodeId);
	const port = node?.inputs.find((p) => p.id === target?.portId);
	const binding = port?.binding;
	const producer = binding?.kind === "connection" ? binding.source : undefined;
	// The card has a control for this input, which also connects it.
	const inline = node?.parameters?.arguments.some(
		(a) => (a.portId ?? a.label) === port?.id,
	);
	const canConnect = capabilities.connect === true;
	const wire = insertion(node, capabilities, port?.id);
	const { answer, waiting, ready } = useChoices(
		session,
		!target || !port || !canConnect
			? undefined
			: swapping && producer
				? { kind: "targets", producer, from: target }
				: inline
					? undefined
					: { kind: "sources", target },
		"Checking connections…",
	);
	const shown = !!port;
	// The event of an earlier close can still be on its way, so look at the dialog itself.
	useLayoutEffect(() => {
		if (target && shown && !dialog.current?.open) dialog.current?.showModal();
	}, [target, shown]);
	// Start at the first thing that can be done, once it is known.
	const settled = shown && !waiting;
	useLayoutEffect(() => {
		if (target && settled)
			(
				dialog.current?.querySelector<HTMLElement>(
					".menu-choices button:not([aria-disabled])",
				) ??
				dialog.current?.querySelector<HTMLElement>(
					"button:not([aria-disabled])",
				)
			)?.focus();
	}, [target, settled]);
	// Another edit can take the input away.
	useEffect(() => {
		if (target && !shown) open(undefined);
	}, [target, shown]);
	if (!target || !node || !port) return null;
	async function run({ command }: MenuChoice) {
		if (busy || !answer) return;
		setBusy(true);
		report();
		const done = await edits.act(
			command,
			answer.graph,
			(reason) => {
				if (!dialog.current?.open) return false;
				report(reason);
				return true;
			},
			from.current,
		);
		setBusy(false);
		if (done) dialog.current?.close();
	}
	const choices = answer?.choices.map((choice) => (
		<MenuEntry
			key={choice.label}
			label={choice.label}
			reason={reasonAgainst(choice.preview)}
			paused={busy || blocked || !ready}
			choose={() => void run(choice)}
		/>
	));
	return (
		<dialog
			ref={dialog}
			className="component-panel structured-dialog"
			aria-label="Graph actions"
			onCancel={(e) => {
				if (busy) e.preventDefault();
			}}
			onClose={(e) => {
				if (!e.currentTarget.open) open(undefined);
			}}
		>
			<div className="grid gap-3">
				<h2>{swapping ? "Choose an input" : node.name + " · " + port.id}</h2>
				<div className="menu-choices grid gap-3">
					{!swapping && wire && (
						<MenuEntry
							label="Insert step"
							reason={wire.reason}
							paused={busy || blocked}
							choose={() => {
								const trigger = from.current;
								dialog.current?.close();
								if (trigger) edits.insert(target, trigger);
							}}
						/>
					)}
					{!swapping && producer && canConnect && (
						<MenuEntry
							label="Swap inputs"
							paused={busy || blocked}
							choose={() => {
								report();
								swap(true);
							}}
						/>
					)}
					{!swapping && inline && !producer && (
						<p>
							{binding?.kind === "unbound"
								? `Use + on the card to add ${port.id}.`
								: `Edit ${port.id} on the card.`}
						</p>
					)}
					{!swapping && !inline && canConnect && <h2>Connect from</h2>}
					{waiting && <p role="status">{waiting}</p>}
					{answer && !answer.error && !choices?.length && (
						<p>
							{swapping
								? "No inputs available."
								: "No compatible outputs available."}
						</p>
					)}
					{choices}
				</div>
				{answer?.error && <p role="alert">{answer.error}</p>}
				<ProblemAlert problem={problem} />
				<button
					className="disclosure disabled:opacity-50"
					type="button"
					disabled={busy}
					onClick={() => dialog.current?.close()}
				>
					Cancel
				</button>
			</div>
		</dialog>
	);
}
