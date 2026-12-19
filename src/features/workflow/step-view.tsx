import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import { useId, useState } from "react";
import { DataTable } from "@/components/data-table";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, PanelBottom, Sigma, Table2 } from "@/ui/icons";
import { Ports } from "./graph";
import { StepEdit } from "./step-edit";

export function StepView({
	position,
	steps,
	step,
	stale,
	session,
	selected,
	select,
}: {
	position?: { gridRow: number; gridColumn: number };
	step: Step;
	steps?: readonly Step[];
	stale?: boolean;
	session?: WorkflowSession;
	selected?: boolean;
	select?: () => void;
}) {
	const id = useId();
	const [code, setCode] = useState(true);
	const [result, setResult] = useState(true);
	const Icon = step.result.kind === "table" ? Table2 : Sigma;
	return (
		<article
			data-node={step.id}
			style={position}
			tabIndex={-1}
			aria-labelledby={id}
			className="step"
			data-selected={selected}
			data-kind={step.result.kind}
		>
			{steps && !!step.bindings?.length && (
				<Ports step={step} steps={steps} session={session} />
			)}
			<div className="flex flex-wrap items-center gap-2">
				<Icon className="text-accent" size={17} aria-hidden />
				<h2 id={id} className="mr-auto text-sm font-medium italic">
					{select ? (
						<button
							type="button"
							className="cursor-pointer underline decoration-dotted underline-offset-4"
							title="Select expression in Code"
							onClick={select}
						>
							{step.name}
						</button>
					) : (
						step.name
					)}
				</h2>
				{session && (
					<StepEdit
						key={JSON.stringify([step.name, step.expression])}
						step={step}
						session={session}
					/>
				)}
				<DisclosureButton
					label={`Expression for ${step.name}`}
					controls={`${id}-code`}
					expanded={code}
					onToggle={() => setCode(!code)}
				>
					<CodeXml size={16} />
				</DisclosureButton>
				<DisclosureButton
					label={`Result for ${step.name}`}
					controls={`${id}-result`}
					expanded={result}
					onToggle={() => setResult(!result)}
				>
					<PanelBottom size={16} />
				</DisclosureButton>
			</div>
			<pre id={`${id}-code`} hidden={!code} className="mt-2 overflow-auto">
				<code>{step.expression}</code>
			</pre>
			<div
				id={`${id}-result`}
				hidden={!result}
				className="mt-4 rounded-lg bg-white"
			>
				{step.result.kind === "table" ? (
					<DataTable stale={stale} label={step.name} {...step.result} />
				) : (
					<p className="px-4 py-3 text-2xl font-semibold tracking-tight tabular-nums">
						{step.result.value}
					</p>
				)}
			</div>
		</article>
	);
}
