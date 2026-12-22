import {
	type ComponentContext,
	type ComponentDescriptor,
	type GraphCommand,
	type GraphNode,
	type PortRef,
	StructuredGraph,
	type TargetChoice,
} from "@analytics-studio/sdk";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileSlot, LeaveGuard } from "@/features/shell/shell";
import { projectLimit } from "@/import-table";
import { ComponentBrowser } from "./component-browser";
import { request, singleOutput, submit } from "./graph-edit";
import { WorkflowCanvas } from "./workflow-canvas";

type InsertContext = Extract<ComponentContext, { kind: "insert" }>;
type Panel =
	| {
			kind: "add";
			context: InsertContext;
			items: readonly ComponentDescriptor[];
	  }
	| { kind: "configure"; context: InsertContext; item: ComponentDescriptor }
	| { kind: "node"; node: GraphNode }
	| { kind: "input"; target: PortRef }
	| { kind: "connect"; choices: readonly TargetChoice[] }
	| { kind: "open"; next: StructuredGraph; baseline?: string | null };
const storageKey = "studio.structured";
function restore() {
	let text: string | null | undefined;
	try {
		text = localStorage.getItem(storageKey);
		return {
			text,
			failed: false,
			editor:
				text === null
					? StructuredGraph.create(
							crypto.getRandomValues(new Uint32Array(4)).join("-"),
						)
					: StructuredGraph.open(text),
		};
	} catch {
		return {
			text,
			failed: true,
			editor: StructuredGraph.create(
				crypto.getRandomValues(new Uint32Array(4)).join("-"),
			),
		};
	}
}
const field = "mt-1 w-full rounded-md border border-line bg-white p-2";
const button = "disclosure disabled:opacity-50";
function label(node: GraphNode) {
	if (node.inputs.some((p) => p.id === "right")) return "Join";
	if (node.inputs.some((p) => p.id === "minimum")) return "Filter";
	return node.outputs[0]?.type === "number" ? "Number" : "Table";
}
export function StructuredProject({ active }: { active: boolean }) {
	const menuSlot = useContext(FileSlot);

	const [initial] = useState(restore);
	const stored = useRef(initial.text);
	// A confirmed import can seed a recovery attempt, but only a successful
	// write establishes the saved baseline for subsequent imports.
	const recovery = useRef<string | null | undefined>(undefined);
	const latestWrite = useRef(0);
	const unsaved = useRef(false);
	const [callStatus, onCalls] = useState<"idle" | "draft" | "pending">("idle");
	const guard = useContext(LeaveGuard);
	useLayoutEffect(() => {
		if (!active || !guard || callStatus === "idle") return;
		guard.current = () =>
			callStatus !== "pending" &&
			window.confirm("Discard the unsaved card edit and switch projects?");
		return () => {
			guard.current = null;
		};
	}, [active, guard, callStatus]);
	const [cardForm, register] = useState<HTMLFormElement | null>(null);
	useLayoutEffect(() => {
		function protect(event: BeforeUnloadEvent) {
			if (unsaved.current || cardForm || callStatus !== "idle") {
				event.preventDefault();
				event.returnValue = true;
			}
		}
		window.addEventListener("beforeunload", protect);
		return () => window.removeEventListener("beforeunload", protect);
	}, [cardForm, callStatus]);
	const [warning, warn] = useState(
		initial.text === undefined
			? "Local storage is unavailable. Export your work before reloading. Once storage returns, open a project to resume saving."
			: initial.failed
				? "Could not restore the local graph. Changes are unsaved. Open a valid project and confirm replacement to resume saving."
				: "",
	);
	const [editor, replace] = useState(initial.editor);

	const trigger = useRef<HTMLButtonElement>(null);
	const [graph, refresh] = useState(editor.readGraph);
	const [panel, show] = useState<Panel>();
	const [error, report] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);

	const cancelButton = useRef<HTMLButtonElement>(null);
	const file = useRef<HTMLInputElement>(null);
	const [loading, load] = useState(false);
	const [busy, setBusy] = useState(false);
	const locked = loading || busy;
	useLayoutEffect(() => {
		if (!active) {
			report("");
			show(undefined);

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
			if (document.activeElement === document.body) trigger.current?.focus();
		}
	}, [active, panel]);

	if (!active) return null;
	const { nodes, revision, graphId } = graph;
	const names = new Map(nodes.map((n) => [n.id, n.name]));
	const projectNode = (n: GraphNode) => ({
		id: n.id,
		name: n.name,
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
	});

	function changed(next = editor) {
		report("");
		unsaved.current = true;
		refresh(next.readGraph());
		// Preserve unreadable data until the user confirms a replacement.
		if (initial.failed && next === initial.editor) return;
		const write = ++latestWrite.current;
		async function persist() {
			try {
				await navigator.locks.request(storageKey, () => {
					if (write !== latestWrite.current) return;
					const expected =
						stored.current === undefined ? recovery.current : stored.current;
					if (localStorage.getItem(storageKey) !== expected) throw Error();
					const text = next.save();
					localStorage.setItem(storageKey, text);
					stored.current = text;
					recovery.current = undefined;
					unsaved.current = false;
					warn("");
				});
			} catch {
				warn(
					"Graph not saved. Storage is unavailable or another tab changed the graph. Export your work before reloading.",
				);
			}
		}
		void persist();
	}
	const controls = { editor, changed, locked };
	function open(next: Panel) {
		if (next.kind !== "connect" || next.choices.length) report("");
		show(next);
	}
	function pick(context: InsertContext) {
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
			changed();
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
						{typeof view.baseline === "string" && (
							<p>
								A saved graph was found in this browser. Replacing the graph
								will overwrite that saved copy too.
							</p>
						)}
						<p>
							Opening this file replaces the current graph and clears its undo
							history. Export first to keep a copy.
						</p>
						<button
							className={button}
							type="button"
							onClick={() => {
								recovery.current = view.baseline;
								replace(view.next);
								changed(view.next);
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
							void commit({
								kind: "insert",
								target: context.target,
								operationId,
								values,
							});
						}}
					>
						<h2>{item.label}</h2>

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
							Insert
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
						<h2>{node.name}</h2>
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
				const node = nodes.find((n) => n.id === target.nodeId);
				const port = node?.inputs.find((p) => p.id === target.portId);
				if (!port) return null;
				const { binding } = port;
				const inline = node?.parameters?.arguments.some(
					(a) => a.label === port.id,
				);
				return (
					<>
						<h2>
							{names.get(target.nodeId)} · {port.id}
						</h2>
						{!inline && port.type === "number" && (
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
						{!inline &&
							!port.required &&
							action("Clear input", {
								kind: "setInput",
								target,
								binding: { kind: "unbound" },
							})}
						{inline && binding.kind !== "connection" && (
							<p>
								{binding.kind === "unbound"
									? `Use + on the card to add ${port.id}.`
									: `Edit ${port.id} on the card.`}
							</p>
						)}
						{!inline && port.id !== "value" && (
							<>
								<h2>Connect from</h2>
								{!nodes.some((n) => n.outputs[0]?.type === port.type) && (
									<p>No compatible outputs available.</p>
								)}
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

	return (
		<>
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
					if (selected.size > projectLimit) {
						report("Project file too large. Your graph is unchanged.");
						return;
					}
					load(true);
					try {
						const next = StructuredGraph.open(await selected.text());
						// Snapshot recovered storage before confirmation, then compare under the lock.
						let baseline: string | null | undefined;
						if (stored.current === undefined) {
							try {
								baseline = localStorage.getItem(storageKey);
							} catch {
								// A file can still be opened without persistence.
								baseline = undefined;
							}
						}
						open({ kind: "open", next, baseline });
					} catch {
						report("Invalid graph file. Your graph is unchanged.");
					} finally {
						load(false);
					}
				}}
			/>
			{menuSlot &&
				createPortal(
					<>
						<button
							className={button}
							type="button"
							disabled={locked}
							onClick={() => {
								save();
							}}
						>
							Export project
						</button>
						<button
							className={button}
							type="button"
							disabled={locked || !!cardForm || callStatus !== "idle"}
							onClick={() => {
								file.current?.click();
							}}
						>
							Open Project
						</button>
					</>,
					menuSlot,
				)}
			{warning && <p role="alert">{warning}</p>}
			{!panel && error && <p role="alert">{error}</p>}
			<WorkflowCanvas
				session={controls}
				addTrigger={trigger}
				onForm={register}
				onCalls={onCalls}
				nodes={nodes.map((node) => ({
					...projectNode(node),
					kind: node.outputs[0]?.type === "table" ? "table" : "scalar",
					label: label(node),
					inputs: node.inputs,
					onActions: () => open({ kind: "node", node }),
					onInput: (target) => open({ kind: "input", target }),
					onInsert: (target) => pick({ kind: "insert", target }),
				}))}
			/>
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
