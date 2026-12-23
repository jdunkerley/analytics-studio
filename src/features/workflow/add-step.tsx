import {
	DiscoveryCursor,
	type DiscoveryResult,
	type GraphDiscovery,
	type GraphEditor,
	type GraphSnapshot,
	type Operation,
	type WorkflowSession,
} from "@analytics-studio/sdk";
import {
	createContext,
	type RefObject,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { CardForm } from "./card-form";
import { ComponentBrowser, useAnchor } from "./component-browser";
import {
	appendStep,
	type CanvasEditor,
	pickerOptions,
	request,
	singleOutput,
	submit,
} from "./graph-edit";
export type RemotePicker = {
	discovery: GraphDiscovery;
	graph: GraphSnapshot;
	writer?: GraphEditor;
	changed?: () => void;
	history?: {
		canUndo: boolean;
		canRedo: boolean;
		undo(): Promise<void>;
		redo(): Promise<void>;
	};
};
export const Disconnected = createContext(false);
export const AsyncComponents = createContext<RemotePicker | undefined>(
	undefined,
);

type Choice = Operation | Omit<Operation, "append">;
function choicesFor(
	result: DiscoveryResult,
	graph: GraphSnapshot,
	producer: string | undefined,
	writer?: GraphEditor,
): readonly Choice[] {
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
			if (!writer) return "This project is read-only.";
			const preview = writer.previewGraphEdit(
				request(graph, {
					kind: "create",
					operationId: d.key,
					name,
					values,
					producer: producer ? singleOutput(graph, producer) : undefined,
				}),
			);
			return preview.status === "ready"
				? undefined
				: preview.status === "rejected"
					? preview.message
					: "Workflow changed. Choose again.";
		},
	}));
}
export function AddStep({
	session,
	trigger,
	producer,
	connect,
	focusAdded,
	disabled,
}: {
	session: WorkflowSession | CanvasEditor | RemotePicker;
	focusAdded: (id: string) => void;
	producer?: string;
	connect?: () => void;
	trigger: RefObject<HTMLButtonElement | null>;
	disabled: boolean;
}) {
	const disconnected = useContext(Disconnected);
	const hint = useId();
	const native = "editor" in session ? session : undefined;
	const remote = "discovery" in session ? session : undefined;
	const graph = native?.editor.readGraph() ?? remote?.graph;
	const [loading, setLoading] = useState(false);
	const state = "read" in session ? session.read() : undefined;
	const revision = graph?.revision ?? state?.revision ?? 0;
	const openedAt = useRef(revision);
	const dialog = useRef<HTMLDialogElement>(null);
	// A native close event can arrive after the same dialog has reopened.
	const [opening, setOpening] = useState<number>();
	const open = opening !== undefined;
	useAnchor(dialog, trigger, open);
	const restoreFocus = useRef(false);
	// Wait for the form to unregister and the opener to become enabled.
	useLayoutEffect(() => {
		if (open || disabled || !restoreFocus.current) return;
		restoreFocus.current = false;
		if (
			document.activeElement === document.body ||
			dialog.current?.contains(document.activeElement)
		)
			trigger.current?.focus();
	}, [open, disabled, trigger]);
	const [choice, choose] = useState<Choice>();
	const [name, rename] = useState("");
	const [values, setValues] = useState<string[]>([]);
	const [error, report] = useState("");
	const [editingCard, setEditingCard] = useState(false);
	const [pending, setPending] = useState(false);
	const { register } = useContext(CardForm);
	const [menu, setMenu] = useState<readonly Choice[]>();

	function available(): readonly Choice[] | undefined {
		if ("editor" in session && graph) {
			const result = session.editor.discover({
				graphId: graph.graphId,
				revision: graph.revision,
				context: producer
					? { kind: "append", producer: singleOutput(graph, producer) }
					: { kind: "source" },
			});
			return choicesFor(result, graph, producer, session.editor);
		}
		return "operations" in session
			? session.operations?.filter(
					(op) => !producer || op.producer === producer,
				)
			: undefined;
	}
	useEffect(() => {
		if (opening === undefined || !remote || editingCard) return;
		const cursor = new DiscoveryCursor(remote.discovery, () => remote.graph);
		async function load(target: RemotePicker, id?: string) {
			try {
				const result = await cursor.query(
					id
						? {
								kind: "append",
								producer: singleOutput(target.graph, id),
							}
						: { kind: "source" },
				);
				if (!result) return;
				setMenu(choicesFor(result, target.graph, id, target.writer));
			} catch (reason) {
				if (active)
					report(
						reason instanceof Error
							? reason.message
							: "Components unavailable.",
					);
			} finally {
				if (active) setLoading(false);
			}
		}
		let active = true;
		setLoading(true);
		setMenu([]);
		choose(undefined);
		report("");
		void load(remote, producer);
		return () => {
			active = false;
			cursor.cancel();
		};
	}, [remote, opening, producer, editingCard]);
	const options = open ? menu : native || remote ? [] : available();
	const onlyConnections = !!connect && !options?.length;
	const steps = graph?.nodes ?? state?.snapshot.steps ?? [];
	useLayoutEffect(() => {
		if (open && !loading && dialog.current?.open)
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
	}, [open, choice, editingCard, onlyConnections, loading]);
	if (!options || (!open && producer && !options.length && !connect && !remote))
		return null;
	const issue = disconnected
		? "Connection lost. Close this dialog and reopen the project."
		: (choice?.component?.unavailable ?? choice?.validate(name, values));
	const valid = choice && !issue;
	const inspectOnly =
		!!remote && (!remote.writer || !!choice?.component?.unavailable);
	const field = "block w-full mt-1 p-2 rounded-md border border-line bg-white";
	const sourceText = remote && !producer;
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
				disabled={
					disconnected ||
					disabled ||
					(!native && !remote && !options.length && !connect)
				}
				title={
					connect
						? "Drag to an input or click to browse"
						: !native && !remote && !options.length
							? "No more compatible operations"
							: undefined
				}
				onClick={() => {
					report("");
					try {
						setMenu(
							"discovery" in session
								? []
								: "editor" in session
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
					restoreFocus.current = false;
					openedAt.current = revision;
					setOpening((previous) => (previous ?? 0) + 1);
					choose(undefined);
					dialog.current?.showModal();
				}}
			>
				{producer ? "+" : steps.length ? "+ Source" : "Add source"}
			</button>
			{!native && !remote && !options.length && !connect && (
				<span className="sr-only">No more compatible operations</span>
			)}
			<dialog
				ref={dialog}
				aria-label="Add step"
				// A closed picker form would still trip the open card edit guard.
				onClose={(event) => {
					if (event.currentTarget.open) return;
					choose(undefined);
					setOpening(undefined);
				}}
				aria-describedby={editingCard ? hint : undefined}
				onCancel={(e) => {
					if (pending && !disconnected) e.preventDefault();
					else restoreFocus.current = !!remote;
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
						{loading && <p role="status">Loading components…</p>}
						{!loading && !error && !options.length && !connect && (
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
										inputs: op.arguments
											.map((a) =>
												a.type
													? `${a.label}: ${a.type}${a.defaultExpression ? ` = ${a.defaultExpression}` : ""}`
													: a.label,
											)
											.join(", "),
										select: () => {
											choose(op);
											rename(op.name);
											setValues(
												op.arguments.map((a, i) =>
													native || remote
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
						ref={remote && !inspectOnly ? register : undefined}
						aria-busy={pending}
						className="space-y-3"
						onSubmit={async (e) => {
							e.preventDefault();
							if (!valid || pending) return;
							setPending(true);
							report("");
							try {
								if ("editor" in session || "discovery" in session) {
									const writer =
										"editor" in session ? session.editor : session.writer;
									if (!writer) return;
									if (!graph || graph.revision !== openedAt.current)
										throw Error(
											"Workflow changed. Choose the component again.",
										);
									const result = await submit(
										writer,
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
									if (!result) throw Error("Step was not created.");
									session.changed?.();
									if ("discovery" in session) {
										dialog.current?.close();
										if (result.affected[0]) focusAdded(result.affected[0]);
										return;
									}
								} else if ("append" in choice)
									await appendStep(session, choice, name, values, openedAt);
								dialog.current?.close();
								const added = (
									"editor" in session
										? session.editor.readGraph().nodes
										: "read" in session
											? session.read().snapshot.steps
											: []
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
						{choice.component?.qualifiedName && (
							<p className="break-all">{choice.component.qualifiedName}</p>
						)}
						{choice.component?.receiverType && (
							<p className="break-all">On {choice.component.receiverType}</p>
						)}
						{choice.component?.documentation && (
							<details>
								<summary>Documentation</summary>
								<p className="whitespace-pre-wrap break-words">
									{choice.component.documentation}
								</p>
							</details>
						)}
						<label className="block">
							Step name
							<input
								className={field}
								value={name}
								readOnly={inspectOnly}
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
									{a.type && (
										<p className="text-xs text-muted break-words">
											{a.label} · {a.type} ·{" "}
											{a.optional
												? a.defaultExpression
													? "Default · " + a.defaultExpression
													: "Optional"
												: "Required"}
										</p>
									)}
									{inspectOnly && a.choices.length > 0 && (
										<p className="text-xs break-words">
											{a.label} choices · <span>{a.choices.join(", ")}</span>
										</p>
									)}
									{!inspectOnly && a.choices.length > 0 && (
										<label>
											{a.label}
											<select
												className={field}
												disabled={pending}
												value={a.choices.includes(value) ? value : ""}
												onChange={(e) => update(e.target.value)}
											>
												{remote && !a.literal && (
													<option value="">Choose a value</option>
												)}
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
												: sourceText
													? ""
													: "(whole number)"}
											<input
												className={field}
												disabled={pending}
												readOnly={inspectOnly}
												inputMode={
													native ? "decimal" : sourceText ? "text" : "numeric"
												}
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
					disabled={pending && !disconnected}
					className="disclosure mt-3"
					onClick={() => {
						restoreFocus.current = !!remote;
						dialog.current?.close();
					}}
				>
					Cancel
				</button>
			</dialog>
		</>
	);
}
