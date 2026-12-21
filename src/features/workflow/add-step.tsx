import type { Operation, WorkflowSession } from "@analytics-studio/sdk";
import {
	type RefObject,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { ComponentBrowser, useAnchor } from "./component-browser";
import {
	appendStep,
	type CanvasEditor,
	pickerOptions,
	request,
	singleOutput,
	submit,
} from "./graph-edit";

export function AddStep({
	session,
	trigger,
	producer,
	connect,
	focusAdded,
	disabled,
}: {
	session: WorkflowSession | CanvasEditor;
	focusAdded: (id: string) => void;
	producer?: string;
	connect?: () => void;
	trigger: RefObject<HTMLButtonElement | null>;
	disabled: boolean;
}) {
	const hint = useId();
	const native = "editor" in session ? session : undefined;
	const graph = native?.editor.readGraph();
	const state = "read" in session ? session.read() : undefined;
	const revision = graph?.revision ?? state?.revision ?? 0;
	const openedAt = useRef(revision);
	const dialog = useRef<HTMLDialogElement>(null);
	const [open, setOpen] = useState(false);
	useAnchor(dialog, trigger, open);
	const [choice, choose] = useState<Choice>();
	const [name, rename] = useState("");
	const [values, setValues] = useState<string[]>([]);
	const [error, report] = useState("");
	const [editingCard, setEditingCard] = useState(false);
	const [pending, setPending] = useState(false);
	const [menu, setMenu] = useState<readonly Choice[]>();
	type Choice = Operation | Omit<Operation, "append">;
	function available(): readonly Choice[] | undefined {
		if ("editor" in session && graph) {
			const result = session.editor.discover({
				graphId: graph.graphId,
				revision: graph.revision,
				context: producer
					? { kind: "append", producer: singleOutput(graph, producer) }
					: { kind: "source" },
			});
			if (result.kind !== "components")
				throw Error(
					result.kind === "unavailable"
						? result.message
						: "Workflow changed. Try again.",
				);
			return result.components.map((d) => ({
				...d,
				id: d.key,
				producer,
				component: d,
				validate: (name, values) => {
					const result = session.editor.previewGraphEdit(
						request(graph, {
							kind: "create",
							operationId: d.key,
							producer: producer ? singleOutput(graph, producer) : undefined,
							name,
							values,
						}),
					);
					return result.status === "rejected" ? result.message : undefined;
				},
			}));
		}
		return "operations" in session
			? session.operations?.filter(
					(op) => !producer || op.producer === producer,
				)
			: undefined;
	}
	const options = open ? menu : native ? [] : available();
	const onlyConnections = !!connect && !options?.length;
	const steps = graph?.nodes ?? state?.snapshot.steps ?? [];
	useLayoutEffect(() => {
		if (open && dialog.current?.open)
			dialog.current
				.querySelector<HTMLElement>(
					editingCard
						? "button"
						: choice
							? "form input"
							: onlyConnections
								? ".connect-input"
								: "input[type=search]",
				)
				?.focus();
	}, [open, choice, editingCard, onlyConnections]);
	if (!options || (!open && producer && !options.length && !connect))
		return null;
	const issue = choice?.validate(name, values);
	const valid = choice && !issue;
	const field = "block w-full mt-1 p-2 rounded-md border border-line bg-white";
	return (
		<>
			<button
				ref={trigger}
				aria-label={
					producer
						? "Add step from " +
							steps.find((step) => step.id === producer)?.name
						: steps.length
							? "Add source"
							: undefined
				}
				className={
					producer
						? "output-add"
						: steps.length
							? "disclosure disabled:opacity-50"
							: "rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
				}
				type="button"
				disabled={disabled || (!native && !options.length && !connect)}
				title={
					connect
						? "Drag to an input or click to browse"
						: !native && !options.length
							? "No more compatible operations"
							: undefined
				}
				onClick={() => {
					report("");
					try {
						setMenu(
							"editor" in session
								? available()
								: pickerOptions(
										session,
										options.filter((o): o is Operation => "append" in o),
									),
						);
					} catch (reason) {
						setMenu([]);
						report(
							reason instanceof Error
								? reason.message
								: "Operations unavailable.",
						);
					}
					setEditingCard(
						!!trigger.current
							?.closest(".canvas")
							?.querySelector(".step form:not(dialog form)"),
					);
					openedAt.current = revision;
					setOpen(true);
					choose(undefined);
					dialog.current?.showModal();
				}}
			>
				{producer ? "+" : steps.length ? "+ Source" : "Add source"}
			</button>
			{!native && !options.length && !connect && (
				<span className="sr-only">No more compatible operations</span>
			)}
			<dialog
				ref={dialog}
				aria-label="Add step"
				// A closed picker form would still trip the open card edit guard.
				onClose={(event) => {
					if (event.currentTarget.open) return;
					choose(undefined);
					setOpen(false);
				}}
				aria-describedby={editingCard ? hint : undefined}
				onCancel={(e) => {
					if (pending) e.preventDefault();
				}}
				className="component-panel"
			>
				<h2 className="mb-4 text-lg font-semibold">
					{choice?.label ??
						(onlyConnections
							? "Connect an output"
							: steps.length
								? "Add a step"
								: "Choose a source")}
				</h2>
				{editingCard ? (
					<p id={hint}>Press Enter or Escape in the open field first.</p>
				) : null}
				{open && !editingCard && (
					<div hidden={!!choice}>
						{connect && (
							<button
								type="button"
								className="connect-input"
								onClick={() => {
									dialog.current?.close();
									connect();
								}}
							>
								Connect {steps.find((s) => s.id === producer)?.name} to an
								input…
							</button>
						)}
						{error && <p role="alert">{error}</p>}
						{!error && !options.length && !connect && (
							<p role="alert">No compatible operations available.</p>
						)}
						{!onlyConnections && options.length > 0 && (
							<ComponentBrowser
								entries={options.map((op) => {
									const parent = steps.find((s) => s.id === op.producer)?.name;
									return {
										id: op.id,
										label: op.label + (parent ? " · from " + parent : ""),
										component: op.component,
										inputs: op.arguments.map((a) => a.label).join(", "),
										select: () => {
											choose(op);
											rename(op.name);
											setValues(
												op.arguments.map((a, i) =>
													native
														? (op.defaults?.[i] ?? "")
														: (a.choices[0] ?? ""),
												),
											);
										},
									};
								})}
							/>
						)}
					</div>
				)}
				{choice && (
					<form
						className="space-y-3"
						onSubmit={async (e) => {
							e.preventDefault();
							if (!valid || pending) return;
							setPending(true);
							report("");
							try {
								if ("editor" in session) {
									if (!graph || graph.revision !== openedAt.current)
										throw Error(
											"Workflow changed. Choose the component again.",
										);
									await submit(
										session.editor,
										request(graph, {
											kind: "create",
											operationId: choice.id,
											name,
											values,
											producer: producer
												? singleOutput(graph, producer)
												: undefined,
										}),
									);
									session.changed();
								} else if ("append" in choice)
									await appendStep(session, choice, name, values, openedAt);
								dialog.current?.close();
								const added = (
									"editor" in session
										? session.editor.readGraph().nodes
										: session.read().snapshot.steps
								).find((step) => step.name === name);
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
						{choice.component && (
							<p className="text-muted">Result · {choice.component.result}</p>
						)}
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
											{a.label}{" "}
											{native
												? "optional" in a && a.optional
													? "(optional)"
													: ""
												: "(whole number)"}
											<input
												className={field}
												disabled={pending}
												inputMode={native ? "decimal" : "numeric"}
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
							Add
						</button>
						<button
							className="ml-2"
							type="button"
							disabled={pending}
							onClick={() => {
								choose(undefined);
								report("");
							}}
						>
							Back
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
