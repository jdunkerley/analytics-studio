import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import { useState } from "react";

export function StepEdit({
	step,
	session,
}: {
	step: Step;
	session: WorkflowSession;
}) {
	const [error, setError] = useState("");
	const [open, setOpen] = useState(false);
	const pending = session.read().status === "pending";
	if (!session.canPatch) return null;
	if (!open)
		return (
			<button
				className="disclosure"
				type="button"
				aria-label={`Edit ${step.name}`}
				onClick={() => setOpen(true)}
			>
				Edit
			</button>
		);
	return (
		<form
			className="order-last flex w-full flex-wrap items-end gap-2 py-2 text-sm"
			onSubmit={async (event) => {
				event.preventDefault();
				if (pending) return;
				const form = event.currentTarget;
				const data = new FormData(form);
				setError("");
				const submission = session.change({
					id: step.id,
					name: String(data.get("name")),
					value: step.editableValue ? String(data.get("value")) : undefined,
				});
				// change publishes the pending revision before yielding. Discard
				// invalidates it even when the same form stays open for a retry.
				const revision = session.read().revision;
				const current = () =>
					form.isConnected && session.read().revision === revision;
				try {
					await submission;
					if (!current()) return;
					setOpen(false);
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
						const field = form.elements.namedItem(
							step.editableValue ? "value" : "name",
						);
						if (field instanceof HTMLInputElement) field.focus();
					}
				}
			}}
		>
			<label>
				Name
				<input
					className="block w-36 rounded border border-line bg-white px-2 py-1.5"
					name="name"
					disabled={pending}
					required
					defaultValue={step.name}
				/>
			</label>
			{step.editableValue && (
				<label>
					Value
					<input
						className="block w-24 rounded border border-line bg-white px-2 py-1.5"
						name="value"
						disabled={pending}
						required
						defaultValue={step.expression}
					/>
				</label>
			)}
			<button
				disabled={pending}
				className="rounded bg-brand px-3 py-1.5 text-white"
				type="submit"
			>
				Update
			</button>
			<button
				disabled={pending}
				className="disclosure"
				type="button"
				onClick={() => {
					setOpen(false);
					setError("");
				}}
			>
				Cancel
			</button>
			{error && (
				<p className="w-full text-red-800" role="alert">
					{error}
				</p>
			)}
		</form>
	);
}
