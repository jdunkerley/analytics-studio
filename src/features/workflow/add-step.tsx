import type { Operation, WorkflowSession } from "@analytics-studio/sdk";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

export function AddStep({
	session,
	trigger,
	focusAdded,
	disabled,
}: {
	session: WorkflowSession;
	focusAdded: (id: string) => void;
	trigger: RefObject<HTMLButtonElement | null>;
	disabled: boolean;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [query, search] = useState("");
	const [choice, choose] = useState<Operation>();
	const [name, rename] = useState("");
	const [values, setValues] = useState<string[]>([]);
	const [error, report] = useState("");
	const [editingCard, setEditingCard] = useState(false);
	const [pending, setPending] = useState(false);
	const options = session.operations;
	const steps = session.read().snapshot.steps;
	useLayoutEffect(() => {
		if (dialog.current?.open)
			dialog.current
				.querySelector<HTMLElement>(
					editingCard ? "button" : choice ? "form input" : "input[type=search]",
				)
				?.focus();
	}, [choice, editingCard]);
	if (!options) return null;
	const issue = choice?.validate(name, values);
	const valid = choice && !issue;
	const field = "block w-full mt-1 p-2 rounded-md border border-line bg-white";
	const matches = options
		.map((op) => ({
			op,
			parent: steps.find((s) => s.id === op.producer)?.name,
		}))
		.filter(({ op, parent }) =>
			(op.label + " " + (parent ?? ""))
				.toLowerCase()
				.includes(query.trim().toLowerCase()),
		);
	return (
		<>
			<button
				ref={trigger}
				className={
					steps.length
						? "disclosure disabled:opacity-50"
						: "rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
				}
				type="button"
				disabled={disabled || !options.length}
				title={!options.length ? "No more compatible operations" : undefined}
				onClick={() => {
					setEditingCard(!!document.querySelector(".step form"));
					search("");
					choose(undefined);
					report("");
					dialog.current?.showModal();
				}}
			>
				{steps.length ? "Add step" : "Add source"}
			</button>
			<dialog
				ref={dialog}
				aria-label="Add step"
				onCancel={(e) => {
					if (pending) e.preventDefault();
				}}
				className="m-auto w-[28rem] max-w-full rounded-2xl bg-white p-6 text-sm shadow-xl backdrop:bg-slate-900/35"
			>
				<h2 className="mb-4 text-lg font-semibold">
					{choice?.label ?? (steps.length ? "Add a step" : "Choose a source")}
				</h2>
				{editingCard ? (
					<p>Update or cancel the open card edit first.</p>
				) : !choice ? (
					<>
						<label>
							Search operations
							<input
								className={field}
								type="search"
								value={query}
								onChange={(e) => search(e.target.value)}
							/>
						</label>
						<div className="my-3 space-y-2">
							{matches.map(({ op, parent }) => (
								<button
									type="button"
									key={op.id}
									className="block w-full rounded-lg border border-line p-3 text-left font-semibold text-brand hover:bg-teal-50 cursor-pointer"
									onClick={() => {
										choose(op);
										rename(op.name);
										setValues(op.arguments.map((a) => a.choices[0] ?? ""));
									}}
								>
									{op.label}
									{parent && " · from " + parent}
								</button>
							))}
							{!matches.length && <p>No matching operations</p>}
						</div>
					</>
				) : (
					<form
						className="space-y-3"
						onSubmit={async (e) => {
							e.preventDefault();
							if (!valid || pending) return;
							setPending(true);
							report("");
							try {
								await session.append(choice, name, values);
								dialog.current?.close();
								const added = session
									.read()
									.snapshot.steps.find((step) => step.name === name);
								if (added) focusAdded(added.id);
							} catch (reason) {
								report(
									reason instanceof Error
										? reason.message
										: "Could not add this step.",
								);
							} finally {
								setPending(false);
							}
						}}
					>
						<label className="block">
							Step name
							<input
								className={field}
								value={name}
								onChange={(e) => rename(e.target.value)}
								disabled={pending}
							/>
						</label>
						{issue && (
							<p aria-live="polite" className="text-muted">
								{issue}
							</p>
						)}
						{choice.arguments.map((a, i) => {
							const update = (value: string) =>
								setValues(values.map((v, j) => (i === j ? value : v)));
							const value = values[i] ?? "";
							return (
								<div key={a.label}>
									{a.choices.length > 0 && (
										<label>
											{a.label}
											<select
												className={field}
												disabled={pending}
												value={a.choices.includes(value) ? value : ""}
												onChange={(e) => update(e.target.value)}
											>
												{a.choices.map((v) => (
													<option key={v}>{v}</option>
												))}
												{a.literal && <option value="">Enter a literal</option>}
											</select>
										</label>
									)}
									{a.literal && !a.choices.includes(value) && (
										<label className="block mt-2">
											{a.label} (whole number)
											<input
												className={field}
												disabled={pending}
												inputMode="numeric"
												value={value}
												onChange={(e) => update(e.target.value)}
											/>
										</label>
									)}
								</div>
							);
						})}
						{error && <p role="alert">{error}</p>}
						<button
							type="submit"
							disabled={!valid || pending}
							className="rounded-md bg-brand px-4 py-2 font-medium text-white cursor-pointer disabled:opacity-50"
						>
							Apply step
						</button>
					</form>
				)}
				<button
					type="button"
					disabled={pending}
					className="disclosure mt-3"
					onClick={() => dialog.current?.close()}
				>
					Cancel
				</button>
			</dialog>
		</>
	);
}
