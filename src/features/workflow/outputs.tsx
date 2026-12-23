import type {
	Connection,
	GraphEdit,
	Step,
	WorkflowSession,
} from "@analytics-studio/sdk";
import { DiscoveryCursor } from "@analytics-studio/sdk";
import {
	useCallback,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { AddStep, AsyncComponents, Disconnected } from "./add-step";
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import {
	type CanvasEditor,
	callAdapter,
	graphChoices,
	remoteTargets,
	submit,
} from "./graph-edit";

type Start = Pick<Connection, "producer" | "from">;
function discoverChoices(
	session: WorkflowSession | CanvasEditor,
	start: Start,
): Choice[] {
	if ("editor" in session) return graphChoices(session.editor, start);
	let unavailable: string | undefined;
	if (session.graphControls) {
		try {
			return graphChoices(session, start);
		} catch (error) {
			unavailable =
				error instanceof Error ? error.message : "Input unavailable.";
		}
	}
	const { revision, snapshot } = session.read();
	return snapshot.steps.flatMap(
		(step) =>
			step.bindings?.map(({ argument }) => {
				const connection = { ...start, to: { stepId: step.id, argument } };
				const name = `${step.name}.${argument}`;
				try {
					return {
						connection,
						revision,
						name,
						description:
							unavailable ?? session.previewConnection(connection, revision),
						valid: unavailable === undefined,
					};
				} catch (error) {
					return {
						connection,
						revision,
						name,
						description:
							error instanceof Error ? error.message : "Input unavailable.",
						valid: false,
					};
				}
			}) ?? [],
	);
}
type Choice = {
	connection: Connection;
	revision: number;
	name: string;
	description: string;
	valid: boolean;
	edit?: GraphEdit;
	accept?: () => void;
};

function nearest(root: HTMLElement, options: Choice[], x: number, y: number) {
	let best: { choice: Choice; x: number; y: number } | undefined;
	const bounds = root.getBoundingClientRect();
	const left = bounds.left + root.clientLeft,
		top = bounds.top + root.clientTop;
	const right = left + root.clientWidth,
		bottom = top + root.clientHeight;
	if (
		x < left ||
		x >= right ||
		y < top ||
		y >= bottom ||
		!root.contains(document.elementFromPoint(x, y))
	)
		return;
	let distance = 19;
	for (const el of root.querySelectorAll<HTMLElement>(
		"[data-argument], [data-input]",
	)) {
		const id = el.closest<HTMLElement>("[data-node]")?.dataset.node;
		const choice = options.find(
			(o) =>
				o.connection.to.stepId === id &&
				o.connection.to.argument === (el.dataset.argument ?? el.dataset.input),
		);
		if (!choice || !el.getClientRects().length) continue;
		const rect = el.getBoundingClientRect();
		const r = {
			left: Math.max(left, rect.left),
			right: Math.min(right, rect.right),
			top: Math.max(top, rect.top),
			bottom: Math.min(bottom, rect.bottom),
		};
		if (r.left >= r.right || r.top >= r.bottom) continue;
		const d = Math.hypot(
			Math.max(r.left - x, 0, x - r.right),
			Math.max(r.top - y, 0, y - r.bottom),
		);
		if (d < distance) {
			distance = d;
			best = { choice, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
		}
	}
	return best;
}

type Gesture = {
	button: HTMLButtonElement;
	root: HTMLElement;
	options: Choice[];
	start: Start;
	revision: number;
	id: number;
	downX: number;
	downY: number;
	dragged: boolean;
};
type Line = {
	x: number;
	y: number;
	endX: number;
	endY: number;
	target?: Choice;
};

export function Outputs({
	step,
	steps,
	session,
	focusAdded,
}: {
	step: Pick<Step, "id" | "name">;
	steps: readonly Pick<Step, "id" | "name" | "bindings">[];
	session?: WorkflowSession | CanvasEditor;
	focusAdded?: (id: string) => void;
}) {
	const calls = useContext(Calls);
	const add = useRef<HTMLButtonElement>(null);
	const remote = useContext(AsyncComponents);
	const picker = session ?? remote;
	const dialog = useRef<HTMLDialogElement>(null);
	const gesture = useRef<Gesture | null>(null);
	const focusAfterSwap = useRef(false);
	const suppress = useRef(false);
	const [line, draw] = useState<Line>();
	const [menu, show] = useState<Choice[]>();
	const [error, report] = useState("");
	const [pending, setPending] = useState(false);
	const native = session && "editor" in session ? session : undefined;
	const state = native
		? {
				status: native.locked ? "pending" : "applied",
				revision: native.editor.readGraph().revision,
			}
		: session && "read" in session
			? session.read()
			: remote && { status: "applied", revision: remote.graph.revision };
	const canConnect = session
		? "editor" in session || session.canConnect
		: !!remote?.writer && remote.graph.capabilities.connect === true;
	const currentRevision = useRef(state?.revision);
	useLayoutEffect(() => {
		currentRevision.current = state?.revision;
	}, [state?.revision]);
	function revisionNow() {
		return session
			? ("editor" in session ? session.editor.readGraph() : session.read())
					.revision
			: currentRevision.current;
	}
	const card = useContext(CardForm);
	const disconnected = useContext(Disconnected);
	const enabled =
		!disconnected &&
		!!picker &&
		state?.status === "applied" &&
		(!card.open || pending);
	const cancel = useCallback(() => {
		const g = gesture.current;
		gesture.current = null;
		if (g) {
			for (const port of g.root.querySelectorAll<HTMLElement>(
				"[data-eligible]",
			))
				delete port.dataset.eligible;
			if (g.button.hasPointerCapture(g.id))
				g.button.releasePointerCapture(g.id);
		}
		draw(undefined);
	}, []);
	useLayoutEffect(() => {
		if (!enabled) return;
		const handleEscape = (e: KeyboardEvent) => {
			if (e.key === "Escape" && gesture.current) {
				suppress.current = true;
				cancel();
			}
		};
		window.addEventListener("keydown", handleEscape);
		window.addEventListener("blur", cancel);
		return () => {
			window.removeEventListener("keydown", handleEscape);
			window.removeEventListener("blur", cancel);
			cancel();
		};
	}, [enabled, cancel]);
	useLayoutEffect(() => {
		if (menu) {
			if (!dialog.current?.open) dialog.current?.showModal();
			else if (menu.length)
				dialog.current
					.querySelector<HTMLButtonElement>(".connection-option:enabled")
					?.focus();
		} else if (focusAfterSwap.current) {
			focusAfterSwap.current = false;
			add.current?.focus();
		}
	}, [menu]);
	function choices(start: Start) {
		try {
			if (session) return discoverChoices(session, start);
			// During a remote drag use ports only for hit testing. The server previews the drop.
			if (!remote || !canConnect) return [];
			return remote.graph.nodes.flatMap((node) =>
				node.inputs.map(
					(port) =>
						({
							name: node.name + "." + port.id,
							connection: {
								...start,
								to: { stepId: node.id, argument: port.id },
							},
							revision: remote.graph.revision,
							description: "Drop to check this connection",
							valid: false,
						}) as Choice,
				),
			);
		} catch (reason) {
			report(reason instanceof Error ? reason.message : "Input unavailable.");
			show([]);
			return undefined;
		}
	}
	function open(options: Choice[] | undefined) {
		if (!options) return;
		report("");
		show(options);
	}
	const cursor = useRef<DiscoveryCursor | undefined>(undefined);
	const graph = useRef(remote?.graph);
	useLayoutEffect(() => {
		graph.current = remote?.graph;
	}, [remote]);
	const [checking, check] = useState(false);
	const graphId = remote?.graph.graphId;
	const revision = state?.revision;
	useLayoutEffect(() => {
		if (graphId === undefined || revision === undefined || !enabled) return;
		return () => {
			cursor.current?.cancel();
			if (dialog.current?.open) dialog.current.close();
		};
	}, [graphId, revision, enabled]);
	async function connect(start: Start, drop?: Choice) {
		if (session || !remote) {
			open(drop ? [drop] : choices(start));
			return;
		}
		cursor.current?.cancel();
		const query = new DiscoveryCursor(remote.discovery, () => graph.current);
		cursor.current = query;
		check(true);
		open([]);
		try {
			const targets = await remoteTargets(query, remote, start);
			if (!targets || !dialog.current?.open) return;
			show(
				drop
					? targets.filter(
							(t) =>
								t.connection.to.stepId === drop.connection.to.stepId &&
								t.connection.to.argument === drop.connection.to.argument,
						)
					: targets,
			);
		} catch (e) {
			if (cursor.current === query)
				report(e instanceof Error ? e.message : "Input unavailable.");
		} finally {
			if (cursor.current === query) check(false);
		}
	}
	const producer = step.id;
	const slots = steps.flatMap(
		(consumer) =>
			consumer.bindings
				?.filter((b) => b.stepId === producer)
				.map(({ argument }) => ({ consumer, argument })) ?? [],
	);
	return (
		<div
			className="outputs"
			onPointerDown={(e) => {
				if (!e.isPrimary || e.button !== 0) return;
				suppress.current = false;
				if (!enabled || !(e.target instanceof Element)) return;
				const button = e.target.closest<HTMLButtonElement>(
					"button.output-add,button.output-slot",
				);
				const root = button?.closest<HTMLElement>(".canvas");
				if (
					!button ||
					button.disabled ||
					!button.setPointerCapture ||
					!root ||
					gesture.current ||
					(button !== add.current && !canConnect)
				)
					return;
				report("");
				const slot = slots[Number(button.dataset.slot)];
				const start = slot
					? {
							producer,
							from: { stepId: slot.consumer.id, argument: slot.argument },
						}
					: { producer };
				gesture.current = {
					button,
					root,
					options: [],
					start,
					revision: state?.revision ?? -1,
					id: e.pointerId,
					downX: e.clientX,
					downY: e.clientY,
					dragged: false,
				};
				button.setPointerCapture(e.pointerId);
			}}
			onPointerMove={(e) => {
				const g = gesture.current;
				if (!g || g.id !== e.pointerId) return;
				const x = e.clientX,
					y = e.clientY;
				if (!g.dragged) {
					if (Math.hypot(x - g.downX, y - g.downY) < 5) return;
					if (g.revision !== revisionNow()) {
						suppress.current = true;
						cancel();
						return;
					}
					const options = canConnect ? choices(g.start) : [];
					if (!options) {
						suppress.current = true;
						cancel();
						return;
					}
					g.options = [
						// A confirmed port uses the same preview and edit as keyboard Connect.
						...options,
						...(g.start.from ? [] : (calls?.targets(producer) ?? [])),
					];
					g.dragged = true;
					suppress.current = true;
					for (const port of g.root.querySelectorAll<HTMLElement>(
						"[data-argument], [data-input]",
					)) {
						const id = port.closest<HTMLElement>("[data-node]")?.dataset.node;
						const entry = g.options.find(
							(o) =>
								o.connection.to.stepId === id &&
								o.connection.to.argument ===
									(port.dataset.argument ?? port.dataset.input),
						);
						if (entry && (session || entry.accept))
							port.dataset.eligible = String(entry.valid);
					}
				}
				const r = g.button.getBoundingClientRect();
				const hit = nearest(g.root, g.options, x, y);
				draw({
					x: r.left + 14,
					y: r.top + r.height / 2,
					endX: hit?.x ?? x,
					endY: hit?.y ?? y,
					target: hit?.choice,
				});
			}}
			onPointerCancel={cancel}
			onLostPointerCapture={(e) => {
				if (e.pointerId === gesture.current?.id) cancel();
			}}
			onPointerUp={(e) => {
				const g = gesture.current;
				if (!g || g.id !== e.pointerId) return;
				cancel();
				if (!g.dragged || g.revision !== revisionNow()) return;
				const hit = nearest(g.root, g.options, e.clientX, e.clientY);
				if (hit) {
					if (hit.choice.accept && !hit.choice.valid)
						report(hit.choice.description);
					else if (hit.choice.accept) hit.choice.accept();
					else void connect(g.start, hit.choice);
					return;
				}
				if (g.start.from) return;
				const under = document.elementFromPoint(e.clientX, e.clientY);
				if (
					under &&
					g.root.contains(under) &&
					!under.closest(".step,button,input,select,form")
				) {
					// Let the pointer click finish before opening a light-dismiss dialog.
					const revision = revisionNow();
					requestAnimationFrame(() => {
						if (revisionNow() === revision) add.current?.click();
					});
				}
			}}
			onClickCapture={(e) => {
				if (e.detail && suppress.current) {
					e.preventDefault();
					e.stopPropagation();
					suppress.current = false;
				}
			}}
		>
			{slots.map(({ consumer, argument }, i) => {
				const key = JSON.stringify([consumer.id, argument]);
				const connected =
					session ||
					remote?.graph.nodes
						.find((n) => n.id === consumer.id)
						?.inputs.some(
							(p) =>
								p.id === argument &&
								p.binding.kind === "connection" &&
								p.binding.source.nodeId === producer,
						);
				return connected && canConnect ? (
					<button
						type="button"
						key={key}
						data-slot={i}
						disabled={!enabled}
						className="output-slot"
						aria-label={`Move ${step.name} connection to ${consumer.name} ${argument}`}
						onClick={() =>
							void connect({
								producer,
								from: { stepId: consumer.id, argument },
							})
						}
					>
						<span className="output-dot" />
					</button>
				) : (
					<span key={key} className="output-slot" aria-hidden="true">
						<span className="output-dot" />
					</span>
				);
			})}
			{picker && focusAdded && (
				<AddStep
					trigger={add}
					producer={producer}
					session={picker}
					disabled={
						session
							? state?.status !== "applied" || (!!native && card.open)
							: card.open
					}
					connect={
						canConnect && !disconnected
							? () => void connect({ producer })
							: undefined
					}
				/>
			)}
			{error && !menu && <span role="alert">{error}</span>}
			{line &&
				createPortal(
					<div className="connection-drag">
						<svg width="100%" height="100%" aria-hidden="true">
							<path
								d={`M ${line.x} ${line.y} C ${line.x} ${line.endY - 56}, ${line.endX} ${line.endY - 56}, ${line.endX} ${line.endY}`}
								stroke="currentColor"
								strokeWidth="2.5"
								fill="none"
							/>
							<circle cx={line.endX} cy={line.endY} r="5" fill="currentColor" />
						</svg>
						<div
							className="connection-hint"
							style={{
								left: Math.max(8, Math.min(line.endX + 14, innerWidth - 308)),
								top: Math.max(8, Math.min(line.endY + 22, innerHeight - 105)),
							}}
						>
							{line.target?.description ??
								(gesture.current?.start.from
									? "Drop on another input to swap connections"
									: canConnect
										? `Connect ${step.name} · Drop on an input or empty canvas`
										: `Drop on empty canvas to add a step from ${step.name}`)}
						</div>
					</div>,
					document.body,
				)}
			{menu &&
				picker &&
				createPortal(
					<dialog
						className="connection-menu"
						aria-label={`Connect ${step.name}`}
						ref={dialog}
						onCancel={(e) => {
							if (pending) e.preventDefault();
						}}
						onClose={(event) => {
							// A queued close event can arrive after a keyboard reopen.
							if (!event.currentTarget.open) {
								cursor.current?.cancel();
								check(false);
								show(undefined);
							}
						}}
					>
						<h2 className="text-lg font-semibold">Connect {step.name}</h2>
						{disconnected && (
							<p role="alert">
								Disconnected. Reopen the project to change connections.
							</p>
						)}
						{checking && <p role="status">Checking connections…</p>}
						{!checking && !error && !menu.length && (
							<p>No inputs available yet.</p>
						)}
						{menu.map((item) =>
							item.valid ? (
								<button
									type="button"
									className="connection-option"
									disabled={pending || !enabled}
									key={item.name}
									onClick={async () => {
										setPending(true);
										if (remote) calls?.setWirePending(true);
										try {
											if (!enabled) throw Error("Input unavailable.");
											if (item.edit) {
												const { graph, writer, changed } = callAdapter(
													session,
													remote,
												);
												if (!writer) throw Error("Input unavailable.");
												if (
													graph?.graphId !== item.edit.graphId ||
													graph.revision !== item.edit.baseRevision
												)
													throw Error(
														"Workflow changed. Start the connection again.",
													);
												await submit(writer, item.edit);
												changed?.();
											} else if (session && "read" in session)
												await session.connect(item.connection, item.revision);
											else throw Error("Input unavailable.");
											focusAfterSwap.current = !!item.connection.from;
											dialog.current?.close();
										} catch (reason) {
											report(
												reason instanceof Error
													? reason.message
													: "Cannot connect.",
											);
										} finally {
											setPending(false);
											if (remote) calls?.setWirePending(false);
										}
									}}
								>
									{item.connection.from ? (
										<>
											<strong>Swap inputs</strong>
											{item.description.split(" · ").map((part) => (
												<span key={part} className="block">
													{part}
												</span>
											))}
										</>
									) : (
										<>Connect · {item.description}</>
									)}
								</button>
							) : (
								<p key={item.name}>
									{item.name} · {item.description}
								</p>
							),
						)}
						{error && <p role="alert">{error}</p>}
						<button
							type="button"
							disabled={pending}
							onClick={() => dialog.current?.close()}
						>
							Cancel
						</button>
					</dialog>,
					document.body,
				)}
		</div>
	);
}
