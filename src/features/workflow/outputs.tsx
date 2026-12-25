import {
	DiscoveryCursor,
	editProblem,
	type GraphEdit,
	type PortRef,
	type Step,
	type StudioSession,
	singleOutput,
} from "@analytics-studio/sdk";
import {
	useCallback,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { ProblemAlert, useProblem } from "@/ui/problem";
import { AddStep } from "./add-step";
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import { request } from "./graph-edit";
import { useStudio } from "./studio";
import { nothingFocused } from "./window-focus";

type Choice = {
	target: PortRef;
	name: string;
	description: string;
	valid: boolean;
	edit?: GraphEdit;
	accept?: () => void;
};
const samePort = (a: PortRef, b: PortRef) =>
	a.nodeId === b.nodeId && a.portId === b.portId;

/** One question about the inputs that can take an output. A drag asks it, and the menu
 * that opens on the drop waits for the same answer. */
interface Query {
	readonly cursor: DiscoveryCursor;
	/** Nothing if the query was cancelled or the graph has moved on. */
	readonly answer: Promise<Choice[] | undefined>;
	choices?: Choice[];
}
function ask(session: StudioSession, producer: string, from?: PortRef): Query {
	const cursor = new DiscoveryCursor(session, () => session.read().graph);
	async function load() {
		const { graph } = session.read();
		const result = await cursor.query({
			kind: "targets",
			producer: singleOutput(graph, producer),
			from,
		});
		if (!result) return;
		if (result.kind !== "targets")
			throw Error(
				result.kind === "unavailable"
					? result.message
					: "Workflow changed. Start the edit again.",
			);
		query.choices = result.choices.map(
			({ name, target, command, preview }) => ({
				name,
				target,
				description:
					preview.status === "ready"
						? preview.description
						: preview.status === "rejected"
							? preview.message
							: "Input unavailable.",
				valid: preview.status === "ready",
				edit: request(graph, command),
			}),
		);
		return query.choices;
	}
	const query: Query = { cursor, answer: load() };
	return query;
}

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
				o.target.nodeId === id &&
				o.target.portId === (el.dataset.argument ?? el.dataset.input),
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
	/** The input whose connection is being moved. */
	from?: PortRef;
	query?: Query;
	revision: number;
	id: number;
	x: number;
	y: number;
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
}: {
	step: Pick<Step, "id" | "name">;
	steps: readonly Pick<Step, "id" | "name" | "bindings">[];
	session: StudioSession;
}) {
	const calls = useContext(Calls);
	const add = useRef<HTMLButtonElement>(null);
	const dialog = useRef<HTMLDialogElement>(null);
	const gesture = useRef<Gesture | null>(null);
	/** What the menu did before it closed. */
	const done = useRef<"connected" | "swapped" | undefined>(undefined);
	const suppress = useRef(false);
	const [line, draw] = useState<Line>();
	// Whether the menu offers to swap two inputs or to connect one.
	const [swapping, swap] = useState(false);
	const [menu, show] = useState<Choice[]>();
	/** A reason in the menu goes with it. One that nothing else shows is beside the output. */
	const [problem, report] = useProblem();
	const [aside, tell] = useProblem();
	const refused = useRef<HTMLButtonElement>(null);
	const [pending, setPending] = useState(false);
	const { graph, capabilities, connection } = useStudio(session);
	const { revision } = graph;
	const canConnect = capabilities.connect === true;
	const card = useContext(CardForm);
	const disconnected = connection !== "open";
	const enabled = !disconnected && (!card.open || pending);
	/** The query that the open menu waits for. */
	const asked = useRef<DiscoveryCursor | undefined>(undefined);
	const submitting = useRef(false);
	const cancel = useCallback(() => {
		const g = gesture.current;
		gesture.current = null;
		if (g) {
			g.query?.cursor.cancel();
			for (const port of g.root.querySelectorAll<HTMLElement>(
				"[data-eligible]",
			))
				delete port.dataset.eligible;
			if (g.button.hasPointerCapture(g.id))
				g.button.releasePointerCapture(g.id);
		}
		draw(undefined);
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: A drag ends when the graph moves on, because nothing can be dropped there.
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
	}, [enabled, cancel, revision]);
	useLayoutEffect(() => {
		if (menu) {
			if (!dialog.current?.open) {
				// A commit can succeed after a lost connection has closed its menu.
				done.current = undefined;
				dialog.current?.showModal();
			} else if (menu.length)
				dialog.current
					.querySelector<HTMLButtonElement>(".connection-option:enabled")
					?.focus();
			return;
		}
		// The browser returns the focus as the menu closes, but this button is disabled then.
		if (done.current === "swapped" || (done.current && nothingFocused()))
			add.current?.focus();
		done.current = undefined;
	}, [menu]);
	// The choice loses the focus while its edit runs. After a refusal the user goes on there,
	// or at the first choice, or at Cancel if there is none.
	useLayoutEffect(() => {
		if (!problem || pending || !dialog.current?.open || !nothingFocused())
			return;
		const choice = refused.current;
		const back = choice?.isConnected && !choice.disabled;
		(back
			? choice
			: dialog.current.querySelector<HTMLButtonElement>("button:enabled")
		)?.focus();
	}, [problem, pending]);
	const closeMenu = useCallback(() => {
		// The dialog says that it has closed in a later task. An answer can come before it.
		asked.current?.cancel();
		if (dialog.current?.open) dialog.current.close();
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: The menu closes when the graph moves on, because its choices no longer apply.
	useLayoutEffect(() => {
		if (!enabled) return;
		return () => {
			// A refused edit can also move the graph on. Its reason has to stay in the menu.
			if (submitting.current && session.read().connection === "open") return;
			closeMenu();
		};
	}, [session, revision, enabled, closeMenu]);
	const producer = step.id;
	async function connect(
		from?: PortRef,
		drop?: Choice,
		query = ask(session, producer, from),
	) {
		const { cursor } = query;
		asked.current?.cancel();
		asked.current = cursor;
		const matching = (choices: Choice[]) =>
			drop ? choices.filter((c) => samePort(c.target, drop.target)) : choices;
		report();
		tell();
		refused.current = null;
		swap(!!from);
		if (query.choices) return show(matching(query.choices));
		check(true);
		show([]);
		try {
			const choices = await query.answer;
			if (choices && asked.current === cursor) show(matching(choices));
		} catch (e) {
			if (asked.current === cursor)
				report(e instanceof Error ? e.message : "Input unavailable.");
		} finally {
			if (asked.current === cursor) check(false);
		}
	}
	const [checking, check] = useState(false);
	/** Inputs to aim at before the answer says which of them take this output. */
	const unchecked = () =>
		graph.nodes.flatMap((node) =>
			node.inputs.map((port) => ({
				name: node.name + "." + port.id,
				target: { nodeId: node.id, portId: port.id },
				description: "Drop to check this connection",
				valid: false,
			})),
		);
	function mark(g: Gesture, options: Choice[]) {
		for (const port of g.root.querySelectorAll<HTMLElement>(
			"[data-argument], [data-input]",
		)) {
			const target = {
				nodeId: port.closest<HTMLElement>("[data-node]")?.dataset.node ?? "",
				portId: port.dataset.argument ?? port.dataset.input ?? "",
			};
			const entry = options.find((o) => samePort(o.target, target));
			if (entry) port.dataset.eligible = String(entry.valid);
		}
	}
	function follow(g: Gesture) {
		const r = g.button.getBoundingClientRect();
		const hit = nearest(g.root, g.options, g.x, g.y);
		draw({
			x: r.left + 14,
			y: r.top + r.height / 2,
			endX: hit?.x ?? g.x,
			endY: hit?.y ?? g.y,
			target: hit?.choice,
		});
	}
	function startDrag(g: Gesture) {
		g.dragged = true;
		suppress.current = true;
		// Slots on cards that are not confirmed. The session answers for them itself.
		const slots = g.from ? [] : (calls?.targets(producer) ?? []);
		if (!canConnect) {
			g.options = slots;
			return mark(g, slots);
		}
		g.options = [...unchecked(), ...slots];
		mark(g, slots);
		g.query = ask(session, producer, g.from);
		g.query.answer.then(
			(choices) => {
				if (!choices || gesture.current !== g) return;
				// A confirmed port uses the same preview and edit as keyboard Connect.
				g.options = [...choices, ...slots];
				mark(g, g.options);
				follow(g);
			},
			(reason) => {
				if (gesture.current !== g) return;
				cancel();
				report(reason instanceof Error ? reason.message : "Input unavailable.");
				show([]);
			},
		);
	}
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
				tell();
				const slot = slots[Number(button.dataset.slot)];
				gesture.current = {
					button,
					root,
					options: [],
					from: slot && { nodeId: slot.consumer.id, portId: slot.argument },
					revision,
					id: e.pointerId,
					x: e.clientX,
					y: e.clientY,
					dragged: false,
				};
				button.setPointerCapture(e.pointerId);
			}}
			onPointerMove={(e) => {
				const g = gesture.current;
				if (!g || g.id !== e.pointerId) return;
				if (!g.dragged) {
					if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return;
					if (g.revision !== session.read().graph.revision) {
						suppress.current = true;
						cancel();
						return;
					}
					startDrag(g);
				}
				g.x = e.clientX;
				g.y = e.clientY;
				follow(g);
			}}
			onPointerCancel={cancel}
			onLostPointerCapture={(e) => {
				if (e.pointerId === gesture.current?.id) cancel();
			}}
			onPointerUp={(e) => {
				const g = gesture.current;
				if (!g || g.id !== e.pointerId) return;
				const { query } = g;
				// The menu can take the query over, so ending the gesture must not cancel it.
				g.query = undefined;
				cancel();
				const current = () => session.read().graph.revision === g.revision;
				const hit =
					g.dragged && current()
						? nearest(g.root, g.options, e.clientX, e.clientY)
						: undefined;
				if (hit && !hit.choice.accept) {
					void connect(g.from, hit.choice, query);
					return;
				}
				query?.cursor.cancel();
				if (!g.dragged || !current()) return;
				if (hit) {
					if (hit.choice.valid) hit.choice.accept?.();
					else tell(hit.choice.description);
					return;
				}
				if (g.from) return;
				const under = document.elementFromPoint(e.clientX, e.clientY);
				if (
					under &&
					g.root.contains(under) &&
					!under.closest(".step,button,input,select,form")
				) {
					// Let the pointer click finish before opening a light-dismiss dialog.
					requestAnimationFrame(() => {
						if (current()) add.current?.click();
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
				const connected = graph.nodes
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
							void connect({ nodeId: consumer.id, portId: argument })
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
			{(capabilities.append || canConnect) && (
				<AddStep
					trigger={add}
					producer={producer}
					session={session}
					disabled={!card.adding}
					connect={
						canConnect && !disconnected ? () => void connect() : undefined
					}
				/>
			)}
			<ProblemAlert problem={aside} />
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
								(gesture.current?.from
									? "Drop on another input to swap connections"
									: canConnect
										? `Connect ${step.name} · Drop on an input or empty canvas`
										: `Drop on empty canvas to add a step from ${step.name}`)}
						</div>
					</div>,
					document.body,
				)}
			{menu &&
				createPortal(
					<dialog
						className="connection-menu"
						aria-label={`Connect ${step.name}`}
						ref={dialog}
						onCancel={(e) => {
							if (pending) e.preventDefault();
							else asked.current?.cancel();
						}}
						onClose={(event) => {
							// A queued close event can arrive after a keyboard reopen.
							if (!event.currentTarget.open) {
								asked.current?.cancel();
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
						{!checking && !problem && !menu.length && (
							<p>No inputs available yet.</p>
						)}
						{menu.map((item) =>
							item.valid ? (
								<button
									type="button"
									className="connection-option"
									disabled={pending || !enabled}
									key={item.name}
									onClick={async (e) => {
										refused.current = e.currentTarget;
										report();
										setPending(true);
										submitting.current = true;
										calls?.setCommitting(true);
										try {
											const { edit } = item;
											if (!enabled || !edit) throw Error("Input unavailable.");
											if (session.read().graph.revision !== edit.baseRevision)
												throw Error(
													"Workflow changed. Start the connection again.",
												);
											const problem = editProblem(await session.commit(edit));
											if (problem) throw Error(problem);
											done.current = swapping ? "swapped" : "connected";
											closeMenu();
										} catch (reason) {
											const text =
												reason instanceof Error
													? reason.message
													: "Cannot connect.";
											const open =
												dialog.current?.open &&
												session.read().connection === "open";
											if (open) report(text);
											else tell(text);
										} finally {
											submitting.current = false;
											setPending(false);
											calls?.setCommitting(false);
										}
									}}
								>
									{swapping ? (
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
						<ProblemAlert problem={problem} />
						<button type="button" disabled={pending} onClick={closeMenu}>
							Cancel
						</button>
					</dialog>,
					document.body,
				)}
		</div>
	);
}
