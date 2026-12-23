import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import {
	type RefObject,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { ComponentBrowser, useAnchor } from "./component-browser";
import { changeStep, components } from "./graph-edit";

export function StreamAction({
	onWire = false,
	step,
	trigger,
	steps,
	session,
}: {
	onWire?: boolean;
	step: Step;
	trigger: RefObject<HTMLButtonElement | null>;
	steps: readonly Step[];
	session: WorkflowSession;
}) {
	const reason = useId();
	const formId = useId();

	const dialog = useRef<HTMLDialogElement>(null);
	const [error, setError] = useState("");
	const [pending, setPending] = useState(false);
	const [matched, setMatched] = useState(true);
	const openedAt = useRef(session.read().revision);
	const [open, setOpen] = useState(false);
	const [conflict, setConflict] = useState(false);
	useLayoutEffect(() => {
		if (open) dialog.current?.showModal();
	}, [open]);
	const [selection, select] = useState<Step["insert"]>();
	const [unavailable, setUnavailable] = useState(false);
	const insert = open && step.insert && selection ? selection : step.insert;
	const parameterLabel = insert?.parameterLabel ?? "Parameter";
	useAnchor(dialog, trigger, open && !!insert);
	if (!session.canPatch || (!insert && !step.replacements)) return null;
	const choices = steps.filter((s) => step.replacements?.includes(s.id));
	const blocked = !insert && !choices.length;
	const consumers = steps.filter((s) =>
		s.bindings?.some((b) => b.stepId === step.id),
	);
	const source = steps.find((s) =>
		step.bindings?.some(
			(b) => b.argument === insert?.argument && b.stepId === s.id,
		),
	);
	const immediate = !!insert && session.graphControls;
	async function commit(value: string) {
		if (pending) return;
		const graph = trigger.current?.closest(".stream-graph");
		setPending(true);
		setError("");
		try {
			await changeStep(
				session,
				{
					id: step.id,
					name: step.name,
					stream: insert
						? {
								kind: "insert",
								argument: insert.argument,
								value,
							}
						: { kind: "remove", replacement: value },
				},
				openedAt,
			);
			setOpen(false);
			requestAnimationFrame(() =>
				graph
					?.querySelector<HTMLElement>(
						`[data-node="${CSS.escape(insert ? step.id : value)}"]`,
					)
					?.focus(),
			);
		} catch (reason) {
			setError(
				reason instanceof Error ? reason.message : "Could not update input.",
			);
		} finally {
			setPending(false);
		}
	}
	if (onWire && (!insert || !source)) return null;
	const label =
		onWire && source && insert
			? `${insert.label} between ${source.name} and ${step.name}`
			: insert
				? insert.label + " before " + step.name
				: "Remove " + step.name;
	return (
		<>
			<button
				ref={onWire ? trigger : undefined}
				className={
					onWire ? "wire-insert" : "disclosure mt-2 aria-disabled:opacity-50"
				}
				title={onWire ? label : undefined}
				data-insert={onWire ? insert?.argument : undefined}
				disabled={onWire && session.read().status !== "applied"}
				type="button"
				aria-disabled={onWire ? undefined : blocked}
				aria-describedby={blocked ? reason : undefined}
				aria-label={label}
				onClick={() => {
					if (blocked) return;
					trigger.current?.focus();
					setConflict(!!document.querySelector(".step form"));
					setMatched(true);
					setError("");
					openedAt.current = session.read().revision;
					setUnavailable(false);
					select(undefined);
					if (insert && session.graphControls) {
						const graph = session.readGraph();
						const offered =
							graph &&
							components(session, graph, {
								kind: "insert",
								target: { nodeId: step.id, portId: insert.argument },
							}).find((c) => c.key === insert.component?.key);
						if (offered?.arguments.length !== 1) {
							setUnavailable(true);
						} else
							select({
								...insert,
								label: offered.label,
								component: offered,
								parameterLabel: offered.arguments[0]?.label,
								defaultValue: offered.defaults[0] ?? "",
							});
					}
					setOpen(true);
				}}
			>
				{onWire ? "+" : (insert?.label ?? "Remove")}
			</button>
			{blocked ? (
				<span id={reason} className="text-xs text-muted">
					No compatible replacement
				</span>
			) : (
				open &&
				createPortal(
					<dialog
						aria-label={label}
						onClose={() => setOpen(false)}
						ref={dialog}
						onCancel={(e) => {
							if (pending) e.preventDefault();
						}}
						className={
							insert
								? "component-panel insertion-panel"
								: "m-auto w-[28rem] max-w-full rounded-2xl bg-white p-6 text-sm text-ink shadow-xl backdrop:bg-slate-900/35"
						}
					>
						<div className="stream-content">
							<h2 className="mb-3 text-lg font-semibold">{label}</h2>
							{unavailable && !conflict ? (
								<p role="alert">Insert unavailable.</p>
							) : conflict ? (
								<p>Update or cancel the open card edit first.</p>
							) : (
								<>
									{insert && (
										<ComponentBrowser
											disabled={pending}
											onMatch={immediate ? undefined : setMatched}
											entries={[
												{
													id: insert.label,
													label: insert.label,
													component: insert.component,
													inputs: `${source?.name ?? insert.argument} · ${parameterLabel}`,
													select: immediate
														? () => void commit(insert.defaultValue)
														: () =>
																dialog.current
																	?.querySelector<HTMLInputElement>(
																		"input[name=value]",
																	)
																	?.focus(),
												},
											]}
										/>
									)}
									{!immediate && (
										<form
											id={formId}
											className={insert ? "space-y-2" : "space-y-4"}
											onSubmit={async (e) => {
												e.preventDefault();
												if (pending || !matched) return;
												const value = String(
													new FormData(e.currentTarget).get("value") ?? "",
												);
												await commit(value);
											}}
										>
											{insert ? (
												<label hidden={!matched} className="block">
													{parameterLabel}
													<input
														name="value"
														inputMode="numeric"
														className="block mt-1 w-full rounded-md border border-line p-2"
														required
														defaultValue={insert.defaultValue}
														disabled={pending || !matched}
													/>
												</label>
											) : (
												<>
													<p>
														Replace this input for{" "}
														{consumers.map((s) => s.name).join(", ") ||
															"no downstream steps"}
														.
													</p>
													<label className="block">
														Replacement
														<select
															name="value"
															className="block mt-1 w-full rounded-md border border-line p-2"
															disabled={pending}
														>
															{choices.map((s) => (
																<option key={s.id} value={s.id}>
																	{s.name}
																</option>
															))}
														</select>
													</label>
												</>
											)}
										</form>
									)}
									{error && <p role="alert">{error}</p>}
								</>
							)}
						</div>
						<div className={insert ? "shrink-0 pt-2" : "pt-4"}>
							{!immediate && !conflict && !unavailable && (
								<button
									form={formId}
									type="submit"
									hidden={!matched}
									disabled={pending}
									className="rounded-md bg-brand px-4 py-2 text-white cursor-pointer"
								>
									{insert ? "Insert" : "Remove step"}
								</button>
							)}
							<button
								type="button"
								className={conflict ? "disclosure" : "disclosure ml-2"}
								disabled={pending}
								onClick={() => dialog.current?.close()}
							>
								Cancel
							</button>
						</div>
					</dialog>,
					document.body,
				)
			)}
		</>
	);
}
