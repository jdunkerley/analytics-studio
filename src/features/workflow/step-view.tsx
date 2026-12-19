import type { Step } from "@analytics-studio/sdk";
import { useId, useState } from "react";
import { DataTable } from "@/components/data-table";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, PanelBottom, Sigma, Table2 } from "@/ui/icons";

export function StepView({ step, stale }: { step: Step; stale?: boolean }) {
	const id = useId();
	const [code, setCode] = useState(true);
	const [result, setResult] = useState(true);
	const Icon = step.result.kind === "table" ? Table2 : Sigma;
	return (
		<article aria-labelledby={id} className="step" data-kind={step.result.kind}>
			<div className="flex items-center gap-2">
				<Icon className="text-accent" size={17} aria-hidden />
				<h2 id={id} className="mr-auto text-sm font-medium italic">
					{step.name}
				</h2>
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
