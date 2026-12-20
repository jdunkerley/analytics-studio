import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { CardForm } from "./card-form";
import { changeStep } from "./graph-edit";
import { reference, tokens, tone } from "./syntax";

export function StepEdit({
	step,
	field,
	session,
}: {
	step: Step;
	field: "name" | "expression";
	session: WorkflowSession;
}) {
	const [error, setError] = useState("");
	const card = useContext(CardForm);
	const openedAt = useRef(session.read().revision);
	const [open, setOpen] = useState(false);
	const pending = session.read().status === "pending";
	const cancelling = useRef(false);
	const input = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const rename = field === "name";
	const label = rename ? "Name" : step.editableValue ? "Value" : "Expression";
	function close() {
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
	if (!open)
		return (
			<button
				type="button"
				ref={trigger}
				className="cursor-text max-w-full text-left whitespace-pre-wrap [overflow-wrap:anywhere] hover:bg-white/5 rounded"
				aria-label={
					rename ? "Rename " + step.name : "Change expression for " + step.name
				}
				disabled={card.open}
				onClick={() => {
					cancelling.current = false;
					openedAt.current = session.read().revision;
					setOpen(true);
				}}
			>
				{rename ? step.name : <Expression step={step} />}
			</button>
		);
	return (
		<form
			ref={card.register}
			className="flex flex-wrap items-center gap-2 text-sm not-italic"
			onKeyDown={(event) => {
				if (event.key === "Escape" && !pending) {
					event.preventDefault();
					cancelling.current = true;
					close();
				}
			}}
			onSubmit={async (event) => {
				event.preventDefault();
				if (pending) return;
				const form = event.currentTarget;
				const data = new FormData(form);
				setError("");
				const submission = changeStep(
					session,
					{
						id: step.id,
						name: rename ? String(data.get("entry")) : step.name,
						value: step.editableValue
							? rename
								? step.expression
								: String(data.get("entry"))
							: undefined,
						expression:
							!rename && !step.editableValue
								? String(data.get("entry"))
								: undefined,
					},
					openedAt,
				);
				// change publishes the pending revision before yielding. Discard
				// invalidates it even when the same form stays open for a retry.
				const revision = session.read().revision;
				const current = () =>
					form.isConnected && session.read().revision === revision;
				try {
					await submission;
					if (!current()) return;
					close();
				} catch (reason) {
					if (!current()) return;
					setError(
						reason instanceof Error && reason.message.trim()
							? reason.message
							: "Cannot update step.",
					);
					if (
						document.activeElement === document.body ||
						form.contains(document.activeElement)
					) {
						input.current?.focus();
					}
				}
			}}
		>
			<input
				ref={input}
				onBlur={(event) => {
					if (
						!cancelling.current &&
						!pending &&
						!event.currentTarget.disabled &&
						!event.currentTarget.form?.contains(event.relatedTarget)
					)
						event.currentTarget.form?.requestSubmit();
				}}
				aria-label={label}
				className="min-w-0 grow rounded border border-brand bg-white px-2 py-1 font-mono"
				name="entry"
				required
				disabled={pending}
				defaultValue={step[field]}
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
