import type { Step, StudioSession } from "@analytics-studio/sdk";
import { useContext, useId, useState } from "react";
import { DataTable } from "@/components/data-table";
import { DisclosureButton } from "@/ui/disclosure-button";
import {
	ChartColumn,
	CodeXml,
	FileText,
	Sigma,
	Table2,
	Trash2,
} from "@/ui/icons";
import { CardArguments } from "./arguments";
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import { CardMenu } from "./card-menu";
import { Ports } from "./graph";
import { type CardEdits, insertion } from "./graph-edit";
import { Outputs } from "./outputs";
import { PlusButton } from "./plus-button";
import { Expression, StepEdit } from "./step-edit";
import { useStudio } from "./studio";
import { tone } from "./syntax";
import type { CanvasNode } from "./workflow-canvas";

export function StepView({
	session,
	edits,
	position,
	steps,
	node,
	nodes,
	stale,
	selected,
	remove,
	select,
}: {
	session: StudioSession;
	edits: CardEdits;
	position?: { gridRow: number; gridColumn: number };
	node: CanvasNode;
	nodes: readonly CanvasNode[];
	steps?: readonly Step[];
	stale?: boolean;
	selected?: boolean;
	remove?: () => void;
	select?: () => void;
}) {
	const step = node.source;
	const { graph, capabilities } = useStudio(session);
	// A call that waits for its input has neither, and is named beside its arguments.
	const confirmed = !!step || !!node.inputs;
	const card = useContext(CardForm);
	const wire = insertion(
		graph.nodes.find((n) => n.id === node.id),
		capabilities,
	);
	const before = node.bindings?.find(
		(b) => b.argument === wire?.target.portId,
	)?.stepId;
	const place = `Insert between ${nodes.find((n) => n.id === before)?.name} and ${node.name}`;
	const id = useId();
	const multiline =
		capabilities.setExpression && step && /[\r\n]/.test(step.expression);
	const calls = useContext(Calls);
	const inlineValue =
		step?.editableValue &&
		calls?.list.some((c) => c.id === step.id && c.existing);
	const icon =
		node.kind === "table" && !node.bindings?.length ? (
			<FileText size={17} />
		) : node.kind === "table" ? (
			<Table2 size={17} />
		) : (
			<Sigma size={17} />
		);
	const [code, setCode] = useState(true);
	const [result, setResult] = useState(true);

	return (
		<article
			data-node={node.id}
			style={position}
			tabIndex={-1}
			aria-label={node.name}
			className="step"
			data-selected={selected}
			data-kind={node.kind}
			data-tone={
				step
					? tone(step)
					: node.kind === "scalar"
						? "number"
						: node.bindings?.length
							? "table"
							: "source"
			}
		>
			{wire && (
				<PlusButton
					className="wire-insert"
					data-insert={wire.target.portId}
					aria-label={place}
					title={place}
					disabled={!card.adding}
					reason={card.reason ?? wire.reason}
					onClick={(e) => edits.insert(wire.target, e.currentTarget)}
				>
					+
				</PlusButton>
			)}
			{step && steps && !!step.bindings?.length && (
				<Ports step={step} steps={steps} />
			)}
			<div className="step-heading flex flex-wrap items-center gap-2">
				<CardMenu
					node={node}
					icon={icon}
					session={session}
					select={select}
					edits={edits}
				/>
				<div className="mr-auto min-w-0 text-sm font-medium italic text-accent font-mono">
					{confirmed && capabilities.rename === true ? (
						<StepEdit field="name" step={node} session={session} />
					) : (
						node.name
					)}
				</div>
				{remove && (
					<button
						type="button"
						className="disclosure delete-node"
						title="Delete node (Delete)"
						aria-label={"Delete " + node.name}
						onClick={remove}
					>
						<Trash2 size={16} />
					</button>
				)}
				{node.label && <span className="text-muted">{node.label}</span>}
				{step && (
					<>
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
							label={`Expression for ${node.name}`}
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
							label={`Result for ${node.name}`}
							controls={`${id}-result`}
							expanded={result}
							onToggle={() => setResult(!result)}
						>
							<ChartColumn size={16} />
						</DisclosureButton>
					</>
				)}
			</div>
			<CardArguments id={node.id} />
			{!confirmed && node.bindings?.length && steps ? (
				<Ports step={node} steps={steps} />
			) : null}
			{!step && !!node.inputs?.length && (
				<div className="grid grid-flow-col auto-cols-fr gap-2 py-2">
					{node.inputs?.map((p, i) => {
						const source =
							p.binding.kind === "connection"
								? p.binding.source.nodeId
								: undefined;
						const value = source
							? nodes.find((n) => n.id === source)?.name
							: p.binding.kind === "literal"
								? String(p.binding.value)
								: p.binding.kind === "missing"
									? "Missing"
									: "Unbound";
						const target = { nodeId: node.id, portId: p.id };

						return (
							<button
								type="button"
								key={p.id}
								className="disclosure max-w-full truncate"
								disabled={
									card.open || !(capabilities.connect || capabilities.insert)
								}
								data-missing={p.binding.kind === "missing"}
								title={value}
								data-argument={p.id}
								onClick={(e) => edits.input(target, e.currentTarget)}
							>
								{source && (
									<span
										aria-hidden="true"
										data-receiver="true"
										data-source={source}
										data-argument={p.id}
										className="absolute -top-1 h-2 w-2 rounded-full"
										style={{
											left:
												((i + 0.5) * 100) / (node.inputs?.length || 1) + "%",
											background: "var(--wire)",
										}}
									/>
								)}
								{p.id} · {value}
							</button>
						);
					})}
				</div>
			)}
			{step && (
				<>
					<div
						id={id + "-code"}
						hidden={!code}
						className="expression font-mono overflow-auto"
					>
						{capabilities.setExpression === true &&
						!multiline &&
						!inlineValue ? (
							<StepEdit field="expression" step={step} session={session} />
						) : (
							<Expression step={step} steps={steps} />
						)}
						{multiline && capabilities.code === "draft" && (
							<p className="text-muted text-xs">
								Edit multiline expressions in Code.
							</p>
						)}
					</div>
					<div id={`${id}-result`} hidden={!result} className="step-result">
						{node.diagnostic ? (
							<p className="diagnostic whitespace-pre-wrap">
								{node.diagnostic}
							</p>
						) : step.blocked ? (
							<p
								data-missing="true"
								data-argument={
									step.bindings?.some((b) => b.literal === "missing()")
										? "table"
										: undefined
								}
							>
								{step.bindings?.some((b) => b.literal === "missing()")
									? "Missing table"
									: "Missing upstream input"}
							</p>
						) : !node.preview ? (
							<p>Result unavailable</p>
						) : node.preview.kind === "table" ? (
							<DataTable stale={stale} label={node.name} {...node.preview} />
						) : (
							<p className="text-base font-semibold tracking-tight tabular-nums">
								{node.preview.value}
							</p>
						)}
					</div>
				</>
			)}
			{confirmed && <Outputs step={node} steps={nodes} session={session} />}
		</article>
	);
}
