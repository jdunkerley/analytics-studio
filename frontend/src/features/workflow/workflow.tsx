import type { WorkflowSnapshot } from "@analytics-studio/sdk";
import { useState } from "react";
import { StepView } from "@/features/workflow/step-view";
import { DisclosureButton } from "@/ui/disclosure-button";
import { CodeXml, Terminal } from "@/ui/icons";

export function Workflow({ snapshot }: { snapshot: WorkflowSnapshot }) {
	const [panel, setPanel] = useState<"Code" | "Logs" | null>(null);
	return (
		<>
			<section
				aria-label="Workflow"
				className="canvas min-h-0 flex-1 overflow-auto"
			>
				<div className="mx-auto max-w-xl px-5 py-10">
					{snapshot.steps.map((step) => (
						<StepView step={step} key={step.id} />
					))}
				</div>
			</section>
			<div className="border-t border-line">
				<div className="flex gap-1 px-3 py-1">
					{(["Code", "Logs"] as const).map((name) => (
						<DisclosureButton
							label={name}
							key={name}
							expanded={panel === name}
							controls="drawer"
							onToggle={() => setPanel(panel === name ? null : name)}
						>
							{name === "Code" ? <CodeXml size={15} /> : <Terminal size={15} />}
							{name}
						</DisclosureButton>
					))}
				</div>
				<pre
					id="drawer"
					hidden={panel === null}
					className="max-h-[35dvh] overflow-auto border-t border-line px-5 py-4 text-sm leading-6"
				>
					{panel === "Code" ? snapshot.source : snapshot.logs.join("\n")}
				</pre>
			</div>
		</>
	);
}
