import {
	type ComponentContext,
	type ComponentDescriptor,
	type GraphCommand,
	type GraphNode,
	type PortRef,
	StructuredGraph,
	type TargetChoice,
} from "@analytics-studio/sdk";
import { useLayoutEffect, useRef, useState } from "react";
import { ComponentBrowser } from "./component-browser";
import { Graph, streamLayout } from "./graph";
import { request, singleOutput, submit } from "./graph-edit";

type Panel =
	| {
			kind: "add";
			context: ComponentContext;
			items: readonly ComponentDescriptor[];
	  }
	| { kind: "configure"; context: ComponentContext; item: ComponentDescriptor }
	| { kind: "node"; node: GraphNode }
	| { kind: "input"; target: PortRef }
	| { kind: "connect"; choices: readonly TargetChoice[] }
	| { kind: "open"; next: StructuredGraph };
const field = "mt-1 w-full rounded-md border border-line bg-white p-2";
const button = "disclosure disabled:opacity-50";
function label(node: GraphNode) {
	if (node.inputs.some((p) => p.id === "right")) return "Join";
	if (node.inputs.some((p) => p.id === "minimum")) return "Filter";
	return node.outputs[0]?.type === "number" ? "Number" : "Table";
}
export function StructuredCanvas({ active }: { active: boolean }) {
	const [editor, replace] = useState(() =>
		StructuredGraph.create(
			crypto.getRandomValues(new Uint32Array(4)).join("-"),
		),
	);
	const [graph, refresh] = useState(editor.readGraph);
	const [panel, show] = useState<Panel>();
	const [error, report] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);
	const saveButton = useRef<HTMLButtonElement>(null);
	const cancelButton = useRef<HTMLButtonElement>(null);
	const file = useRef<HTMLInputElement>(null);
	const dragGraph = useRef(graph);
	const drag = useRef<readonly TargetChoice[]>([]);
	const [loading, load] = useState(false);
	const [busy, setBusy] = useState(false);
	const locked = loading || busy;
	useLayoutEffect(() => {
		if (!active) {
			show(undefined);
			drag.current = [];
			return;
		}
		if (panel) {
			if (!dialog.current?.open) dialog.current?.showModal();
			if (panel.kind === "open") cancelButton.current?.focus();
			else
				dialog.current
					?.querySelector<HTMLElement>("input,button:enabled")
					?.focus();
		} else if (dialog.current?.open) {
			dialog.current.close();
			// The invoking control may have disappeared during the edit.
			if (document.activeElement === document.body) saveButton.current?.focus();
		}
	}, [active, panel]);

	if (!active) return null;
	const { nodes, revision, graphId } = graph;
	const names = new Map(nodes.map((n) => [n.id, n.name]));
	const steps = nodes.map((n) => ({
		id: n.id,
		bindings: n.inputs.flatMap((p) =>
			p.binding.kind === "connection"
				? [
						{
							argument: p.id,
							kind:
								p.role === "parameter"
									? ("scalar" as const)
									: ("table" as const),
							stepId: p.binding.source.nodeId,
						},
					]
				: [],
		),
	}));
	const positions = streamLayout(steps);
	function open(next: Panel) {
		if (next.kind !== "connect" || next.choices.length) report("");
		show(next);
	}
	function pick(context: ComponentContext) {
		const result = editor.discover({ graphId, revision, context });
		if (result.kind === "components")
			open({ kind: "add", context, items: result.components });
		else
			report(
				result.kind === "unavailable"
					? result.message
					: "Workflow changed. Try again.",
			);
	}
	function targets(producer: PortRef, from?: PortRef) {
		const response = editor.discover({
			graphId,
			revision,
			context: { kind: "targets", producer, from },
		});
		if (response.kind === "targets") return response.choices;
		report(
			response.kind === "unavailable"
				? response.message
				: "Workflow changed. Try again.",
		);
		return [];
	}
	async function commit(command: GraphCommand) {
		if (locked) return;
		setBusy(true);
		try {
			await submit(editor, request(graph, command));
			refresh(editor.readGraph());
			show(undefined);
			report("");
		} catch (e) {
			report(e instanceof Error ? e.message : "Edit failed.");
		} finally {
			setBusy(false);
		}
	}
	function action(
		title: string,
		command: GraphCommand,
		preview = editor.previewGraphEdit(request(graph, command)),
	) {
		return (
			<div key={title}>
				<button
					type="button"
					className={button}
					disabled={locked || preview.status !== "ready"}
					onClick={() => commit(command)}
				>
					{title}
				</button>
				{preview.status === "rejected" && (
					<small className="text-muted"> {preview.message}</small>
				)}
			</div>
		);
	}
	function save() {
		const a = document.createElement("a");
		const url = URL.createObjectURL(
			new Blob([editor.save()], { type: "application/json" }),
		);
		a.href = url;
		a.download = "workflow.graph.json";
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function contents(view: Panel) {
		switch (view.kind) {
			case "open":
				return (
					<>
						<h2>Replace structured graph?</h2>
						<p>
							Opening this file replaces the current graph and clears its undo
							history. Save first to keep your work.
						</p>
						<button
							className={button}
							type="button"
							onClick={() => {
								replace(view.next);
								refresh(view.next.readGraph());
								show(undefined);
							}}
						>
							Replace graph
						</button>
					</>
				);
			case "add":
				return (
					<>
						<h2>Choose a component</h2>
						{view.items.length ? (
							<ComponentBrowser
								entries={view.items.map((item) => ({
									id: item.key,
									label: item.label,
									component: item,
									inputs: item.arguments.map((a) => a.label).join(", "),
									select: () =>
										open({ kind: "configure", item, context: view.context }),
								}))}
							/>
						) : (
							<p>No compatible components.</p>
						)}
					</>
				);
			case "configure": {
				const { item, context } = view;
				return (
					<form
						className="grid gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							const data = new FormData(event.currentTarget);
							const values = item.arguments.map((_, i) =>
								String(data.get(String(i))),
							);
							const operationId = item.key;
							void commit(
								context.kind === "insert"
									? {
											kind: "insert",
											target: context.target,
											operationId,
											values,
										}
									: {
											kind: "create",
											operationId,
											producer:
												context.kind === "append"
													? context.producer
													: undefined,
											name: String(data.get("name")),
											values,
										},
							);
						}}
					>
						<h2>{item.label}</h2>
						{context.kind !== "insert" && (
							<label>
								Step name
								<input
									className={field}
									name="name"
									required
									defaultValue={item.name}
								/>
							</label>
						)}
						{item.arguments.map((a, i) => (
							<label key={a.label}>
								{a.label}
								{a.optional ? " (optional)" : ""}
								<input
									className={field}
									type="number"
									step="any"
									name={String(i)}
									required={!a.optional}
									defaultValue={item.defaults[i]}
								/>
							</label>
						))}
						<button className={button} disabled={locked} type="submit">
							{context.kind === "insert" ? "Insert" : "Add"}
						</button>
					</form>
				);
			}
			case "connect":
				return (
					<>
						<h2>Choose an input</h2>
						{!view.choices.length && <p>No inputs available.</p>}
						{view.choices.map((c) => action(c.name, c.command, c.preview))}
					</>
				);
			case "node": {
				const { node } = view;
				const nodeId = node.id;
				return (
					<>
						<form
							className="grid gap-2"
							onSubmit={(e) => {
								e.preventDefault();
								void commit({
									kind: "rename",
									nodeId,
									name: String(new FormData(e.currentTarget).get("name")),
								});
							}}
						>
							<label>
								Step name
								<input
									required
									name="name"
									defaultValue={node.name}
									className={field}
								/>
							</label>
							<button type="submit" disabled={locked} className={button}>
								Rename
							</button>
						</form>
						{label(node) === "Filter" && (
							<>
								{action("Bypass", { kind: "bypass", nodeIds: [nodeId] })}
								<h2>Move filter to</h2>
								{nodes.flatMap((n) =>
									n.inputs
										.filter(
											(p) =>
												p.type === "table" &&
												p.binding.kind === "connection" &&
												n.id !== nodeId,
										)
										.map((p) =>
											action(n.name + "." + p.id, {
												kind: "move",
												nodeId,
												target: { nodeId: n.id, portId: p.id },
											}),
										),
								)}
							</>
						)}
						{action("Delete", { kind: "delete", nodeIds: [nodeId] })}
					</>
				);
			}
			case "input": {
				const { target } = view;
				const port = nodes
					.find((n) => n.id === target.nodeId)
					?.inputs.find((p) => p.id === target.portId);
				if (!port) return null;
				const { binding } = port;
				return (
					<>
						<h2>
							{names.get(target.nodeId)} · {port.id}
						</h2>
						{port.type === "number" && (
							<form
								className="grid gap-2"
								onSubmit={(e) => {
									e.preventDefault();
									void commit({
										kind: "setInput",
										target,
										binding: {
											kind: "literal",
											value: Number(
												new FormData(e.currentTarget).get("literal"),
											),
										},
									});
								}}
							>
								<label>
									Value
									<input
										className={field}
										name="literal"
										type="number"
										step="any"
										required
										defaultValue={
											binding.kind === "literal" ? String(binding.value) : ""
										}
									/>
								</label>
								<button disabled={locked} className={button} type="submit">
									Set value
								</button>
							</form>
						)}
						{binding.kind === "connection" && port.type === "table" && (
							<button
								className={button}
								type="button"
								onClick={() => pick({ kind: "insert", target })}
							>
								Insert step
							</button>
						)}
						{binding.kind === "connection" && (
							<button
								className={button}
								type="button"
								onClick={() =>
									open({
										kind: "connect",
										choices: targets(binding.source, target),
									})
								}
							>
								Swap inputs
							</button>
						)}
						{!port.required &&
							action("Clear input", {
								kind: "setInput",
								target,
								binding: { kind: "unbound" },
							})}
						{port.id !== "value" && (
							<>
								<h2>Connect from</h2>
								{nodes
									.filter((n) => n.outputs[0]?.type === port.type)
									.map((n) =>
										action(n.name, {
											kind: "setInput",
											target,
											binding: {
												kind: "connection",
												source: singleOutput(graph, n.id),
											},
										}),
									)}
							</>
						)}
					</>
				);
			}
		}
	}

	const add = (
		<button
			type="button"
			className={button}
			disabled={locked}
			onClick={() => pick({ kind: "source" })}
		>
			+ Source
		</button>
	);
	return (
		<>
			<div className="flex flex-wrap items-center gap-2 pb-3">
				<strong>Structured graph</strong>
				<span className="mr-auto text-muted">
					Revision {revision} · In memory
				</span>
				<button
					className={button}
					type="button"
					disabled={locked || !editor.canUndo}
					onClick={() => {
						editor.undo();
						refresh(editor.readGraph());
						report("");
					}}
				>
					Undo
				</button>
				<button
					className={button}
					type="button"
					disabled={locked || !editor.canRedo}
					onClick={() => {
						editor.redo();
						refresh(editor.readGraph());
						report("");
					}}
				>
					Redo
				</button>
				<button
					className={button}
					type="button"
					disabled={locked}
					ref={saveButton}
					onClick={save}
				>
					Save graph
				</button>
				<button
					className={button}
					type="button"
					disabled={locked}
					onClick={() => file.current?.click()}
				>
					Open graph
				</button>
				<input
					hidden
					ref={file}
					type="file"
					aria-label="Graph file"
					accept=".json"
					onChange={async (e) => {
						const selected = e.currentTarget.files?.[0];
						e.currentTarget.value = "";
						if (!selected) return;
						load(true);
						try {
							const next = StructuredGraph.open(await selected.text());
							open({ kind: "open", next });
						} catch {
							report("Invalid graph file. Your graph is unchanged.");
						} finally {
							load(false);
						}
					}}
				/>
			</div>
			{!panel && error && <p role="alert">{error}</p>}
			<section
				className="canvas min-h-0 flex-1 overflow-auto"
				inert={locked}
				aria-label="Structured workflow"
			>
				{!nodes.length ? (
					<div className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 shadow-sm">
						<h2 className="text-lg font-semibold">Start a structured graph</h2>
						<p className="my-3 text-muted">
							Add a table or number to build a workflow without running queries.
							Save a copy before leaving this page.
						</p>
						{add}
					</div>
				) : (
					<Graph steps={steps} addSource={add}>
						{nodes.map((node) => {
							const producer = singleOutput(graph, node.id);
							const canAppend = node.outputs[0]?.type === "table";
							const slots = node.inputs.length + Number(canAppend);
							const uses = steps.flatMap((s) =>
								s.bindings
									.filter((b) => b.stepId === node.id)
									.map((b) => ({ id: s.id, argument: b.argument })),
							);
							return (
								<article
									className="step"
									data-tone={node.outputs[0]?.type}
									aria-label={node.name}
									key={node.id}
									data-node={node.id}
									style={positions.get(node.id)}
								>
									<div className="step-heading flex items-center">
										<strong
											className="mr-auto truncate text-accent"
											title={node.name}
										>
											{node.name}
										</strong>
										<span className="text-muted">{label(node)}</span>
										<button
											type="button"
											className={button}
											aria-label={"Actions for " + node.name}
											onClick={() => open({ kind: "node", node })}
										>
											•••
										</button>
									</div>
									<div className="grid grid-flow-col auto-cols-fr gap-2 py-2">
										{node.inputs.map((p, i) => {
											const source =
												p.binding.kind === "connection"
													? p.binding.source.nodeId
													: undefined;
											const value = source
												? names.get(source)
												: p.binding.kind === "literal"
													? String(p.binding.value)
													: "Unbound";
											const target = { nodeId: node.id, portId: p.id };
											return (
												<button
													type="button"
													key={p.id}
													className="disclosure max-w-full truncate"
													title={value}
													data-argument={p.id}
													onClick={() => open({ kind: "input", target })}
													onDragOver={(e) => {
														if (
															dragGraph.current === graph &&
															drag.current.some(
																(c) =>
																	c.target.nodeId === node.id &&
																	c.target.portId === p.id &&
																	c.preview.status === "ready",
															)
														)
															e.preventDefault();
													}}
													onDrop={(e) => {
														e.preventDefault();
														if (
															!e.dataTransfer.types.includes(
																"application/x-studio-node",
															)
														)
															return;
														if (dragGraph.current !== graph) return;
														const choice = drag.current.find(
															(c) =>
																c.target.nodeId === node.id &&
																c.target.portId === p.id,
														);
														drag.current = [];
														if (choice?.preview.status === "ready")
															open({ kind: "connect", choices: [choice] });
													}}
												>
													{source && (
														<span
															aria-hidden="true"
															data-receiver="true"
															data-source={source}
															data-argument={p.id}
															className="absolute -top-1 h-2 w-2 rounded-full"
															style={{
																left: ((i + 0.5) * 100) / slots + "%",
																background: "var(--wire)",
															}}
														/>
													)}
													{p.id} · {value}
												</button>
											);
										})}
										{canAppend && (
											<button
												type="button"
												className={button}
												onClick={() => pick({ kind: "append", producer })}
											>
												+ Step
											</button>
										)}
									</div>
									<div className="outputs">
										{uses.map((use) => (
											<span
												className="output-slot"
												key={use.id + "." + use.argument}
											>
												<span className="output-dot" />
											</span>
										))}
										<button
											type="button"
											draggable
											className="output-add"
											aria-label={"Connect from " + node.name}
											onDragStart={(e) => {
												e.dataTransfer.setData(
													"application/x-studio-node",
													node.id,
												);
												dragGraph.current = graph;
												drag.current = targets(producer);
											}}
											onDragEnd={() => {
												drag.current = [];
											}}
											onClick={() =>
												open({ kind: "connect", choices: targets(producer) })
											}
										>
											+
										</button>
									</div>
								</article>
							);
						})}
					</Graph>
				)}
			</section>
			<dialog
				ref={dialog}
				className="component-panel structured-dialog"
				aria-label="Graph actions"
				onCancel={() => show(undefined)}
				onClose={(e) => {
					if (!e.currentTarget.open) show(undefined);
				}}
			>
				<div className="grid gap-3">
					{panel && contents(panel)}
					{error && <p role="alert">{error}</p>}
					<button
						className={button}
						type="button"
						ref={cancelButton}
						onClick={() => show(undefined)}
					>
						Cancel
					</button>
				</div>
			</dialog>
		</>
	);
}
