import type { Step, WorkflowSession } from "@analytics-studio/sdk";
import { useContext, useId, useRef, useState } from "react";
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
import { AsyncComponents } from "./add-step";
import { CardArguments } from "./arguments";
import { CardForm } from "./card-form";
import { Ports } from "./graph";
import type { CanvasEditor } from "./graph-edit";
import { Outputs } from "./outputs";
import { Expression, StepEdit } from "./step-edit";
import { StreamAction } from "./stream-action";
import { tone } from "./syntax";
import type { CanvasNode } from "./workflow-canvas";

export function StepView({
	appendSession,
	position,
	focusAdded,
	steps,
	node,
	nodes,
	stale,
	session,
	selected,
	remove,
	select,
}: {
	focusAdded?: (id: string) => void;
	appendSession?: WorkflowSession | CanvasEditor;
	position?: { gridRow: number; gridColumn: number };
	node: CanvasNode;
	nodes: readonly CanvasNode[];
	steps?: readonly Step[];
	stale?: boolean;
	session?: WorkflowSession;
	selected?: boolean;
	remove?: () => void;
	select?: () => void;
}) {
	const step = node.source;
	const native =
		appendSession && "editor" in appendSession ? appendSession : undefined;
	const card = useContext(CardForm);
	const blocked = !!native && (native.locked || card.open);
	const primary = node.inputs?.find(
		(p) => p.role === "primary" && p.binding.kind === "connection",
	);
	const id = useId();
	const [actions, showActions] = useState(false);

	const insertTrigger = useRef<HTMLButtonElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const canEdit = session?.canPatch;
	const remote = useContext(AsyncComponents);
	const capabilities = remote?.writer && remote.graph.capabilities;
	const rename = canEdit ? session : capabilities?.rename ? remote : undefined;
	const multiline =
		capabilities?.setExpression && step && /[\r\n]/.test(step.expression);
	const expression =
		canEdit && (step?.editableExpression || step?.editableValue)
			? session
			: capabilities?.setExpression && !multiline
				? remote
				: undefined;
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
			{primary && (
				<button
					className="wire-insert"
					disabled={blocked}
					type="button"
					data-insert={primary.id}
					aria-label={"Insert before " + node.name}
					onClick={() =>
						node.onInsert?.({ nodeId: node.id, portId: primary.id })
					}
				>
					+
				</button>
			)}
			{step?.insert && steps && appendSession && "read" in appendSession && (
				<StreamAction
					onWire
					trigger={insertTrigger}
					step={step}
					steps={steps}
					session={appendSession}
				/>
			)}
			{step && steps && !!step.bindings?.length && (
				<Ports step={step} steps={steps} session={session} />
			)}
			<div className="step-heading flex flex-wrap items-center gap-2">
				{select || canEdit || node.onActions ? (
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
							aria-expanded={node.onActions ? undefined : actions}
							disabled={blocked}
							aria-label={"Actions for " + node.name}
							title="Step actions"
							onClick={() =>
								node.onActions ? node.onActions() : showActions(!actions)
							}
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
							{step && session && steps && (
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
					{native ? (
						<StepEdit
							field="name"
							step={{ id: node.id, name: node.name, value: "" }}
							session={native}
						/>
					) : step && rename ? (
						<StepEdit field="name" step={step} session={rename} />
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
			{!step && !native && node.bindings?.length && steps ? (
				<Ports step={node} steps={steps} />
			) : null}
			{native && (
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
						if (p.id === "value")
							return (
								<StepEdit
									key={p.id}
									field="value"
									step={{
										id: node.id,
										name: node.name,
										value: value ?? "",
									}}
									session={native}
								/>
							);
						return (
							<button
								type="button"
								key={p.id}
								className="disclosure max-w-full truncate"
								disabled={blocked}
								data-missing={p.binding.kind === "missing"}
								title={value}
								data-argument={p.id}
								onClick={() => node.onInput?.(target)}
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
						{expression ? (
							<StepEdit field="expression" step={step} session={expression} />
						) : (
							<Expression step={step} steps={steps} />
						)}
						{multiline && capabilities?.editSource && (
							<p className="text-muted text-xs">
								Edit multiline expressions in Code.
							</p>
						)}
					</div>
					<div id={`${id}-result`} hidden={!result} className="step-result">
						{step.blocked ? (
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
			{(step || native) && (
				<Outputs
					step={node}
					steps={nodes}
					session={appendSession}
					focusAdded={focusAdded}
				/>
			)}
		</article>
	);
}
