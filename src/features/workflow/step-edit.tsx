import {
	editProblem,
	type GraphCommand,
	type Step,
	type StudioSession,
} from "@analytics-studio/sdk";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import { useStudio } from "./studio";
import { reference, tokens, tone } from "./syntax";
import { windowLeft } from "./window-focus";

type Field =
	| { readonly field: "name"; readonly step: Pick<Step, "id" | "name"> }
	| { readonly field: "expression"; readonly step: Step };

function command({ step, field }: Field, entry: string): GraphCommand {
	const nodeId = step.id;
	if (field === "name") return { kind: "rename", nodeId, name: entry };
	return step.editableValue
		? { kind: "setValue", nodeId, value: entry }
		: { kind: "setExpression", nodeId, expression: entry };
}
/** Edit a card's name or expression in place. Enter and leaving the field submit a
 * change. A value that was refused is sent again only by Enter, or once it is edited. */
export function StepEdit({
	session,
	...edit
}: Field & { readonly session: StudioSession }) {
	const { step, field } = edit;
	const pending = !!useStudio(session).pending;
	const card = useContext(CardForm);
	const paused = useContext(Calls)?.paused;
	const [open, setOpen] = useState(false);
	const [error, setError] = useState("");
	const openedAt = useRef({ graphId: "", revision: 0 });
	// The submission that this field waits for. A discarded one can answer much later.
	const awaited = useRef<object>(undefined);
	const cancelling = useRef(false);
	const leaving = useRef(false);
	const refused = useRef<string>(undefined);
	// Nobody knows whether the last edit was saved.
	const unsure = useRef(false);
	const input = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const text = field === "name" ? step.name : step.expression;
	function close() {
		awaited.current = undefined;
		setError("");
		setOpen(false);
		requestAnimationFrame(() => {
			if (document.activeElement === document.body) trigger.current?.focus();
		});
	}
	useLayoutEffect(() => {
		if (open) {
			input.current?.focus();
			input.current?.select();
		}
	}, [open]);
	// The field loses the focus while it is disabled. Return it unless the user has moved on.
	useLayoutEffect(() => {
		if (!error || pending) return;
		const refocus = () => {
			if (document.activeElement === document.body) input.current?.focus();
		};
		if (!leaving.current) return refocus();
		// A local project can refuse before the control that the user chose has the focus.
		const frame = requestAnimationFrame(refocus);
		return () => cancelAnimationFrame(frame);
	}, [error, pending]);
	function refuse(entry: string, reason: string) {
		awaited.current = undefined;
		refused.current = entry;
		setError(reason);
	}
	async function submit(entry: string) {
		const { graph, connection, pending } = session.read();
		if (pending) return;
		if (entry === text) return close();
		const { graphId, revision } = graph;
		// An edit whose outcome is unknown keeps saying so.
		if (connection !== "open")
			return refuse(
				entry,
				unsure.current ? error : "Editing unavailable. Reopen the project.",
			);
		if (
			graphId !== openedAt.current.graphId ||
			revision !== openedAt.current.revision
		)
			return refuse(entry, "Workflow changed. Start the edit again.");
		setError("");
		const submission = {};
		awaited.current = submission;
		const result = await session.commit({
			graphId,
			baseRevision: revision,
			commands: [command(edit, entry)],
		});
		if (awaited.current !== submission) return;
		unsure.current = result.status === "unknown";
		const problem = editProblem(result);
		if (!problem) return close();
		// The document is as it was when the field opened, only at a later revision.
		if (result.status === "rejected" && result.restored !== undefined)
			openedAt.current = { graphId, revision: result.restored };
		refuse(entry, problem);
	}
	if (!open)
		return (
			<button
				type="button"
				ref={trigger}
				className="cursor-text max-w-full text-left whitespace-pre-wrap [overflow-wrap:anywhere] enabled:hover:bg-white/5 rounded"
				aria-label={
					(field === "name" ? "Rename " : "Change expression for ") + step.name
				}
				disabled={card.open}
				// The text stays readable while nothing can be edited. See styles.css.
				data-paused={paused || undefined}
				onClick={() => {
					cancelling.current = false;
					refused.current = undefined;
					unsure.current = false;
					openedAt.current = session.read().graph;
					setError("");
					setOpen(true);
				}}
			>
				{field === "name" ? step.name : <Expression step={step} />}
			</button>
		);
	return (
		<form
			ref={card.register}
			aria-busy={pending}
			className="flex flex-wrap items-center gap-2 text-sm not-italic"
			onKeyDown={(event) => {
				if (event.key === "Escape" && !pending) {
					event.preventDefault();
					cancelling.current = true;
					close();
				}
			}}
			onSubmit={(event) => {
				event.preventDefault();
				if (input.current) void submit(input.current.value);
			}}
			onFocus={() => {
				leaving.current = false;
			}}
		>
			<input
				ref={input}
				// An empty field is explained by the browser, which returns the focus to it.
				onInvalid={(event) => {
					refused.current = event.currentTarget.value;
				}}
				onBlur={({ currentTarget: field, relatedTarget }) => {
					if (
						!windowLeft() &&
						!cancelling.current &&
						!field.disabled &&
						session.read().connection === "open" &&
						field.value !== refused.current &&
						!field.form?.contains(relatedTarget)
					) {
						leaving.current = true;
						field.form?.requestSubmit();
					}
				}}
				aria-label={
					field === "name"
						? "Name"
						: step.editableValue
							? "Value"
							: "Expression"
				}
				className="min-w-0 grow rounded border border-brand bg-white px-2 py-1 font-mono"
				name="entry"
				required
				disabled={pending}
				defaultValue={text}
			/>
			{error && (
				<p className="w-full text-red-800" role="alert">
					{error}
				</p>
			)}
		</form>
	);
}
export function Expression({
	step,
	steps = [],
}: {
	step: Step;
	steps?: readonly Step[];
}) {
	const text = step.member?.call ?? step.expression;
	const start = step.expression.length - text.length;
	return (
		<code>
			{tokens(text).map(({ token, from, style }) => {
				const parameter = step.bindings?.find(
					(b) =>
						b.offset === from + start &&
						b.stepId &&
						b.argument !== step.member?.argument,
				);
				if (parameter)
					return (
						<span
							key={from}
							className="parameter"
							data-anchor={parameter.argument}
						>
							{token}
						</span>
					);

				const producer = reference(step, steps, {
					token,
					from: from + start,
					style,
				});
				return (
					<span
						key={from}
						data-input={
							step.bindings?.find(
								(b) => b.literal !== undefined && b.offset === from + start,
							)?.argument
						}
						className={producer ? "syntax reference" : style}
						data-tone={producer ? tone(producer) : undefined}
					>
						{token}
					</span>
				);
			})}
		</code>
	);
}
