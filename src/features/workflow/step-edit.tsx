import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Disconnected, type RemotePicker } from "./add-step";
import { CardForm } from "./card-form";
import { type CanvasEditor, changeStep, request, submit } from "./graph-edit";
import { reference, tokens, tone } from "./syntax";

export function StepEdit({
	step,
	field,
	session,
}:
	| {
			step: Step;
			field: "name" | "expression";
			session: WorkflowSession | RemotePicker;
	  }
	| {
			step: { id: string; name: string; value: string };
			field: "name" | "value";
			session: CanvasEditor;
	  }) {
	const [error, setError] = useState("");
	const card = useContext(CardForm);
	const disconnected = useContext(Disconnected);
	const [sending, setSending] = useState(false);
	function readRevision() {
		if ("discovery" in session) return session.graph.revision;
		return "editor" in session
			? session.editor.readGraph().revision
			: session.read().revision;
	}
	const openedAt = useRef(readRevision());
	const project = useRef<string>(undefined);
	const [open, setOpen] = useState(false);
	const pending =
		"editor" in session
			? session.locked
			: "read" in session
				? session.read().status === "pending"
				: sending;
	const cancelling = useRef(false);
	const rejectedEntry = useRef<string | undefined>(undefined);
	const input = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const rename = field === "name";
	const label = rename
		? "Name"
		: "value" in step || step.editableValue
			? "Value"
			: "Expression";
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
	useLayoutEffect(() => {
		if (error && !sending && document.activeElement === document.body)
			input.current?.focus();
	}, [error, sending]);
	if (!open)
		return (
			<button
				type="button"
				ref={trigger}
				className="cursor-text max-w-full text-left whitespace-pre-wrap [overflow-wrap:anywhere] hover:bg-white/5 rounded"
				aria-label={
					rename
						? "Rename " + step.name
						: field === "value"
							? "Change value for " + step.name
							: "Change expression for " + step.name
				}
				disabled={card.open}
				onClick={() => {
					cancelling.current = false;
					rejectedEntry.current = undefined;
					openedAt.current = readRevision();
					if ("discovery" in session) project.current = session.graph.graphId;
					setOpen(true);
				}}
			>
				{rename ? (
					step.name
				) : "value" in step ? (
					step.value
				) : (
					<Expression step={step} />
				)}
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
			onSubmit={async (event) => {
				event.preventDefault();
				if (pending) return;
				const form = event.currentTarget;
				const data = new FormData(form);
				setError("");
				if ("editor" in session || "discovery" in session) {
					const graph =
						"editor" in session ? session.editor.readGraph() : session.graph;
					const writer = "editor" in session ? session.editor : session.writer;
					const entry = String(data.get("entry"));
					try {
						if (!writer || disconnected)
							throw Error("Editing unavailable. Reopen the project.");
						if (
							graph.revision !== openedAt.current ||
							("discovery" in session && graph.graphId !== project.current)
						)
							throw Error("Workflow changed. Start the edit again.");
						const edit = request(
							graph,
							rename
								? { kind: "rename", nodeId: step.id, name: entry }
								: field === "expression"
									? {
											kind: "setExpression",
											nodeId: step.id,
											expression: entry,
										}
									: { kind: "setValue", nodeId: step.id, value: Number(entry) },
						);
						if ("discovery" in session) {
							if (entry === input.current?.defaultValue) return close();
							const preview = writer.previewGraphEdit(edit);
							if (preview.status === "rejected") throw Error(preview.message);
							if (preview.status === "conflict")
								throw Error("Workflow changed. Start the edit again.");
							if (preview.status === "unchanged") return close();
							setSending(true);
						}
						await submit(writer, edit);
						session.changed?.();
						close();
					} catch (e) {
						rejectedEntry.current = entry;
						setError(e instanceof Error ? e.message : "Cannot update step.");
						input.current?.focus();
					} finally {
						setSending(false);
					}
					return;
				}
				if ("value" in step) return;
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
				const revision = readRevision();
				const current = () => form.isConnected && readRevision() === revision;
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
						field === "expression" &&
						"discovery" in session &&
						event.currentTarget.value !== event.currentTarget.defaultValue
					)
						return;
					if (
						!cancelling.current &&
						!disconnected &&
						event.currentTarget.value !== rejectedEntry.current &&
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
				type={field === "value" ? "number" : "text"}
				step={field === "value" ? "any" : undefined}
				defaultValue={
					field === "name"
						? step.name
						: "value" in step
							? step.value
							: step.expression
				}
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
