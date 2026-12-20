import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import { useId, useRef, useState } from "react";
import { DataTable } from "@/components/data-table";
import { DisclosureButton } from "@/ui/disclosure-button";
import { ChartColumn, CodeXml, FileText, Sigma, Table2 } from "@/ui/icons";
import { AddStep } from "./add-step";
import { Ports } from "./graph";
import { Expression, StepEdit } from "./step-edit";
import { StreamAction } from "./stream-action";
import { tone } from "./syntax";

export function StepView({
	appendSession,
	position,
	focusAdded,
	steps,
	step,
	stale,
	session,
	selected,
	select,
}: {
	focusAdded?: (id: string) => void;
	appendSession?: WorkflowSession;
	position?: { gridRow: number; gridColumn: number };
	step: Step;
	steps?: readonly Step[];
	stale?: boolean;
	session?: WorkflowSession;
	selected?: boolean;
	select?: () => void;
}) {
	const id = useId();
	const [actions, showActions] = useState(false);
	const addTrigger = useRef<HTMLButtonElement>(null);
	const insertTrigger = useRef<HTMLButtonElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const canEdit = session?.canPatch;
	const icon =
		step.result.kind === "table" && !step.bindings?.length ? (
			<FileText size={17} />
		) : step.result.kind === "table" ? (
			<Table2 size={17} />
		) : (
			<Sigma size={17} />
		);
	const [code, setCode] = useState(true);
	const [result, setResult] = useState(true);

	return (
		<article
			data-node={step.id}
			style={position}
			tabIndex={-1}
			aria-label={step.name}
			className="step"
			data-selected={selected}
			data-kind={step.result.kind}
			data-tone={tone(step)}
		>
			{step.insert && steps && appendSession && (
				<StreamAction
					onWire
					trigger={insertTrigger}
					step={step}
					steps={steps}
					session={appendSession}
				/>
			)}
			{steps && !!step.bindings?.length && (
				<Ports step={step} steps={steps} session={session} />
			)}
			<div className="step-heading flex flex-wrap items-center gap-2">
				{select || canEdit ? (
					<fieldset
						aria-label="Step controls"
						className="relative"
						onBlur={(e) => {
							if (!e.currentTarget.contains(e.relatedTarget))
								showActions(false);
						}}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								showActions(false);
								trigger.current?.focus();
							}
						}}
					>
						<button
							type="button"
							ref={trigger}
							className="disclosure text-accent"
							aria-expanded={actions}
							aria-label={"Actions for " + step.name}
							title="Step actions"
							onClick={() => showActions(!actions)}
						>
							{icon}
						</button>
						<div
							hidden={!actions}
							className="step-actions absolute left-0 top-full z-20 w-48 rounded-lg border border-line bg-white p-2 text-sm shadow-lg"
						>
							{select && (
								<button
									type="button"
									className="disclosure"
									onClick={() => {
										showActions(false);
										select();
									}}
								>
									Show in Code
								</button>
							)}
							{session && steps && (
								<StreamAction
									trigger={trigger}
									step={step}
									steps={steps}
									session={session}
								/>
							)}
						</div>
					</fieldset>
				) : (
					icon
				)}
				<div className="mr-auto min-w-0 text-sm font-medium italic text-accent font-mono">
					{canEdit ? (
						<StepEdit field="name" step={step} session={session} />
					) : (
						step.name
					)}
				</div>
				{step.bindings?.map(
					(b) =>
						b.stepId &&
						b.argument !== step.member?.argument && (
							<span
								key={b.argument}
								className="parameter heading-anchor"
								data-anchor={b.argument}
								aria-hidden
							>
								{steps?.find((item) => item.id === b.stepId)?.name}
							</span>
						),
				)}
				<DisclosureButton
					label={`Expression for ${step.name}`}
					controls={`${id}-code`}
					expanded={code}
					onToggle={() => {
						const field = document
							.getElementById(id + "-code")
							?.querySelector("input");
						if (field) field.focus();
						else setCode(!code);
					}}
				>
					<CodeXml size={16} />
				</DisclosureButton>
				<DisclosureButton
					label={`Result for ${step.name}`}
					controls={`${id}-result`}
					expanded={result}
					onToggle={() => setResult(!result)}
				>
					<ChartColumn size={16} />
				</DisclosureButton>
			</div>
			<div
				id={id + "-code"}
				hidden={!code}
				className="expression font-mono overflow-auto"
			>
				{canEdit && (step.editableExpression || step.editableValue) ? (
					<StepEdit field="expression" step={step} session={session} />
				) : (
					<Expression step={step} steps={steps} />
				)}
			</div>
			<div id={`${id}-result`} hidden={!result} className="step-result">
				{step.result.kind === "table" ? (
					<DataTable stale={stale} label={step.name} {...step.result} />
				) : (
					<p className="text-base font-semibold tracking-tight tabular-nums">
						{step.result.value}
					</p>
				)}
			</div>
			<div className="outputs">
				{steps?.flatMap(
					(consumer) =>
						consumer.bindings
							?.filter((binding) => binding.stepId === step.id)
							.map(({ argument }) => (
								<span
									key={JSON.stringify([consumer.id, argument])}
									className="output-slot"
									aria-hidden="true"
								>
									<span className="output-dot" />
								</span>
							)) ?? [],
				)}
				{appendSession && focusAdded && (
					<AddStep
						trigger={addTrigger}
						producer={step.id}
						focusAdded={focusAdded}
						session={appendSession}
						disabled={appendSession.read().status !== "applied"}
					/>
				)}
			</div>
		</article>
	);
}
