import type {
	InputBinding,
	Step,
	WorkflowSession,
} from "@analytics-studio/sdk";
import {
	type ReactNode,
	type RefObject,
	useContext,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Unplug } from "@/ui/icons";
import { CardForm } from "./card-form";
import { changeStep } from "./graph-edit";

export function streamLayout(steps: readonly Step[]) {
	const positions = new Map<string, { gridRow: number; gridColumn: number }>();
	const sources = steps.filter((s) => !s.bindings?.length);
	for (const step of sources) {
		positions.set(step.id, { gridRow: 1, gridColumn: positions.size + 1 });
	}
	const used = new Set<string>();
	for (const step of steps) {
		if (!step.bindings?.length) continue;
		const table = step.bindings.find((b) => b.kind === "table")?.stepId;
		let gridColumn = positions.get(table ?? "")?.gridColumn ?? 1;
		const gridRow =
			1 +
			Math.max(
				1,
				...step.bindings.map(
					(b) => positions.get(b.stepId ?? "")?.gridRow ?? 0,
				),
			);
		while (used.has(`${gridRow}:${gridColumn}`)) gridColumn++;
		used.add(`${gridRow}:${gridColumn}`);
		positions.set(step.id, { gridRow, gridColumn });
	}
	return positions;
}

function Reconnect({
	trigger,
	session,
	step,
	binding,
	numbers,
}: {
	trigger: RefObject<HTMLButtonElement | null>;
	session: WorkflowSession;
	step: Step;
	binding: InputBinding;
	numbers: readonly Step[];
}) {
	const card = useContext(CardForm);
	const openedAt = useRef(session.read().revision);
	const [open, setOpen] = useState(false);
	const [target, setTarget] = useState(binding.stepId ?? "");
	const [error, setError] = useState("");
	const pending = session.read().status === "pending";
	const source = useRef<HTMLSelectElement>(null);
	useLayoutEffect(() => {
		if (open) source.current?.focus();
	}, [open]);
	function close() {
		setOpen(false);
		// A successful reconnect can replace the keyed form before this resolves.
		requestAnimationFrame(() => {
			if (document.activeElement === document.body) trigger.current?.focus();
		});
	}
	if (!open)
		return (
			<button
				ref={trigger}
				type="button"
				className="disclosure reconnect"
				data-input={
					binding.literal !== undefined ? binding.argument : undefined
				}
				title="Reconnect threshold"
				aria-label={`Reconnect ${binding.argument} for ${step.name}`}
				disabled={card.open}
				onClick={() => {
					openedAt.current = session.read().revision;
					setOpen(true);
				}}
			>
				<Unplug size={15} />
			</button>
		);
	return (
		<form
			ref={card.register}
			className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2 text-sm"
			onSubmit={async (e) => {
				e.preventDefault();
				const form = e.currentTarget;
				const literal = String(new FormData(form).get("literal") ?? "");
				const submission = changeStep(
					session,
					{
						id: step.id,
						name: step.name,
						reconnect: {
							argument: binding.argument,
							...(target ? { stepId: target } : { literal }),
						},
					},
					openedAt,
				);
				const revision = session.read().revision;
				try {
					await submission;
					if (session.read().revision === revision) close();
				} catch (reason) {
					if (form.isConnected && session.read().revision === revision)
						setError(
							reason instanceof Error ? reason.message : "Cannot reconnect.",
						);
				}
			}}
		>
			<label>
				Source{" "}
				<select
					ref={source}
					className="rounded border border-line p-1"
					disabled={pending}
					value={target}
					onChange={(e) => {
						setTarget(e.target.value);
						setError("");
					}}
				>
					{numbers.map((n) => (
						<option key={n.id} value={n.id}>
							{n.name}
						</option>
					))}
					<option value="">Literal</option>
				</select>
			</label>
			{!target && (
				<label>
					Threshold{" "}
					<input
						required
						disabled={pending}
						className="w-24 rounded border border-line p-1"
						name="literal"
						defaultValue={binding.literal}
					/>
				</label>
			)}
			<button
				type="submit"
				disabled={pending}
				className="rounded bg-brand px-3 py-1 text-white"
			>
				Connect
			</button>
			<button
				type="button"
				className="disclosure"
				disabled={pending}
				onClick={() => {
					close();
					setTarget(binding.stepId ?? "");
					setError("");
				}}
			>
				Cancel
			</button>
			{error && (
				<p role="alert" className="text-red-800">
					{error}
				</p>
			)}
		</form>
	);
}

export function Ports({
	step,
	steps,
	session,
}: {
	step: Step;
	steps: readonly Step[];
	session?: WorkflowSession;
}) {
	const scalar = step.bindings?.find((b) => b.kind === "scalar");
	const trigger = useRef<HTMLButtonElement>(null);
	return (
		<>
			<div className="ports">
				{step.bindings?.map((binding) => {
					const producer = steps.find((s) => s.id === binding.stepId);
					if (!producer) return null;
					const member = step.member?.argument === binding.argument;
					return (
						<button
							type="button"
							key={binding.argument}
							className={member ? "port" : "port parameter"}
							data-argument={binding.argument}
							data-source={producer.id}
							data-receiver={
								step.member?.argument === binding.argument ? true : undefined
							}
							title={binding.argument + " · " + producer.name}
							data-kind={binding.kind}
							aria-label={`Trace ${step.name} ${binding.argument} to ${producer.name}`}
							onClick={(e) => {
								const graph = e.currentTarget.closest(".stream-graph");
								const card = Array.from(
									graph?.querySelectorAll<HTMLElement>("[data-node]") ?? [],
								).find((node) => node.dataset.node === producer.id);
								card?.focus();
							}}
						>
							{!member && <span>{producer.name}</span>}
						</button>
					);
				})}
			</div>
			{scalar && session?.canReconnect && (
				<Reconnect
					trigger={trigger}
					key={JSON.stringify(scalar)}
					binding={scalar}
					step={step}
					session={session}
					numbers={steps
						.slice(0, steps.indexOf(step))
						.filter((s) => s.editableValue)}
				/>
			)}
		</>
	);
}

// Leave space below the output controls and above the insertion button.
// Compress the lane spacing for producers with many consumers.
export function wireTurn(
	start: number,
	top: number,
	slot: number,
	count: number,
) {
	const first = top - 42;
	const available = Math.max(0, first - start - 24);
	return first - slot * Math.min(12, available / Math.max(1, count - 1));
}

export function Graph({
	steps,
	addSource,
	children,
}: {
	addSource?: ReactNode;
	steps: readonly Step[];
	children: ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const paths = useRef<SVGSVGElement>(null);
	const columns = Math.max(
		1,
		...Array.from(streamLayout(steps).values(), (p) => p.gridColumn),
	);
	const sourceColumn = steps.filter((s) => !s.bindings?.length).length + 1;
	const extra = !!addSource && sourceColumn > columns;
	const connected = !!addSource || steps.some((s) => s.bindings?.length);
	useLayoutEffect(() => {
		const graph = root.current,
			svg = paths.current;
		if (!steps.length || !graph || typeof ResizeObserver === "undefined")
			return;
		const cards = Array.from(
			graph.querySelectorAll<HTMLElement>("[data-node]"),
		);
		const ports = Array.from(
			graph.querySelectorAll<HTMLElement>("[data-source]"),
		);
		const producers = new Map(cards.map((card) => [card.dataset.node, card]));
		function draw() {
			const unplaced = new Set(
				graph?.querySelectorAll<HTMLElement>("[data-insert]"),
			);
			for (const node of cards) {
				const inline = new Set(
					Array.from(
						node.querySelectorAll<HTMLElement>(
							".expression:not([hidden]) [data-anchor]",
						),
						(el) => el.dataset.anchor,
					),
				);
				for (const fallback of node.querySelectorAll<HTMLElement>(
					".heading-anchor",
				)) {
					fallback.style.display = inline.has(fallback.dataset.anchor)
						? "none"
						: "";
				}
				const anchor =
					node.querySelector<HTMLElement>(".expression:not([hidden])") ??
					node.querySelector<HTMLElement>(".step-heading");
				if (anchor)
					node.style.setProperty(
						"--start-y",
						anchor.offsetTop + Math.min(14, anchor.offsetHeight / 2) + "px",
					);
			}
			if (!graph || !svg) return;
			// Reserve one lane per long connection in each column's left gutter.
			// Outer lanes leave first so later wires can turn inside them.
			const lanes = new Map<HTMLElement, number>();
			const counts = new Map<string, number>();
			for (const port of ports) {
				const producer = producers.get(port.dataset.source);
				const node = port.closest<HTMLElement>("[data-node]");
				if (
					!producer ||
					!node ||
					Number(node.style.gridRowStart) <=
						Number(producer.style.gridRowStart) + 1
				)
					continue;
				const column = producer.style.gridColumnStart;
				const lane = counts.get(column) ?? 0;
				lanes.set(port, lane);
				counts.set(column, lane + 1);
			}
			const spacing = 5;
			const extraSpace =
				Math.max(0, Math.max(0, ...counts.values()) - 2) * spacing;
			graph.style.setProperty("--lane-space", extraSpace + "px");
			const bounds = graph.getBoundingClientRect();
			const rowGap = Number.parseFloat(getComputedStyle(graph).rowGap);
			// Output slots and input ports both follow step and argument order.
			const used = new Map<HTMLElement, number>();
			const wires = ports.map((port) => {
				const producer = producers.get(port.dataset.source);
				const from = producer?.getBoundingClientRect();

				if (!from || !producer) return null;
				const slot = used.get(producer) ?? 0;
				used.set(producer, slot + 1);
				const dots = producer.querySelectorAll(".output-dot");
				const dot = dots[slot]?.getBoundingClientRect();
				if (!dot) return null;
				const color =
					getComputedStyle(producer).getPropertyValue("--step-accent");
				port.style.setProperty("--wire", color);
				const node = port.closest<HTMLElement>("[data-node]");
				if (!port.dataset.receiver && node) {
					const anchor = Array.from(
						node.querySelectorAll<HTMLElement>("[data-anchor]"),
					).find(
						(a) =>
							a.dataset.anchor === port.dataset.argument &&
							a.getClientRects().length,
					);
					if (!anchor) return null;
					const card = node.getBoundingClientRect(),
						rect = anchor.getBoundingClientRect();
					port.style.left = rect.left - card.left + "px";
					port.style.top = rect.top - card.top + "px";
				}
				const to = (port.querySelector("span") ?? port).getBoundingClientRect();
				const x = dot.left + dot.width / 2 - bounds.left;
				const y = from.bottom - bounds.top;
				const end = to.left + to.width / 2 - bounds.left;
				const bottom =
					(port.dataset.receiver
						? to.top + to.height / 2
						: port.getBoundingClientRect().top) - bounds.top;
				const top = (node?.getBoundingClientRect().top ?? to.top) - bounds.top;
				// For a non-adjacent consumer, leave the producer's column before
				// the next row and descend in the gutter beside all intervening cards.
				const lane = lanes.get(port);
				let routeX = x;
				let start = `M ${x} ${y}`;
				if (lane !== undefined) {
					const count = counts.get(producer.style.gridColumnStart) ?? 1;
					routeX = from.left - bounds.left - 8 - (count - lane - 1) * spacing;
					start += ` v ${16 + lane * spacing} q 0 8 -8 8 H ${routeX + 8} q -8 0 -8 8`;
				}
				const turn = wireTurn(
					lane !== undefined ? top - rowGap : y,
					top,
					slot,
					dots.length,
				);
				// Enter beside the heading, then turn above the referenced name.
				const title = node
					?.querySelector(".step-heading .mr-auto")
					?.getBoundingClientRect();
				const entry =
					!port.dataset.receiver && title && title.bottom - bounds.top < bottom
						? Math.max(end, title.right - bounds.left + 12)
						: end;
				const insert = node?.querySelector<HTMLElement>("[data-insert]");
				if (node && insert && insert.dataset.insert === port.dataset.argument) {
					insert.style.left =
						entry + bounds.left - node.getBoundingClientRect().left + "px";
					insert.setAttribute("data-positioned", "");
					unplaced.delete(insert);
				}
				const bend =
					Math.sign(entry - routeX) *
					Math.min(10, Math.abs(entry - routeX) / 2);
				const drop =
					entry === end
						? `V ${bottom}`
						: `V ${bottom - 13} Q ${entry} ${bottom - 8} ${entry - 5} ${bottom - 8} H ${end + 5} Q ${end} ${bottom - 8} ${end} ${bottom - 3} V ${bottom}`;
				const path = document.createElementNS(
					"http://www.w3.org/2000/svg",
					"path",
				);
				path.dataset.producer = port.dataset.source;
				path.style.stroke = color;
				path.setAttribute(
					"d",
					Math.abs(entry - routeX) < 0.5
						? `${start} V ${bottom}`
						: `${start} V ${turn - 10} Q ${routeX} ${turn} ${routeX + bend} ${turn} H ${entry - bend} Q ${entry} ${turn} ${entry} ${turn + 10} ${drop}`,
				);

				return path;
			});
			for (const button of unplaced) button.removeAttribute("data-positioned");
			svg.replaceChildren(...wires.filter((w) => w !== null));
		}
		draw();
		const observer = new ResizeObserver(draw);
		for (const el of [
			graph,
			...cards,
			...ports,
			...graph.querySelectorAll(".expression,.step-heading"),
		])
			observer.observe(el);
		const changes = new MutationObserver(draw);
		changes.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme"],
		});
		for (const node of cards)
			changes.observe(node, {
				subtree: true,
				childList: true,
				attributes: true,
				attributeFilter: ["hidden"],
			});
		return () => {
			changes.disconnect();
			observer.disconnect();
		};
	}, [steps]);
	return (
		<div
			ref={root}
			className={connected ? "stream-graph" : "mx-auto max-w-xl px-5 py-10"}
			style={
				connected
					? {
							gridTemplateColumns:
								`repeat(${columns},minmax(360px,1fr))` +
								(extra ? " 128px" : ""),
							maxWidth: columns * 640 + (extra ? 168 : 0),
						}
					: undefined
			}
		>
			{connected && (
				<svg
					ref={paths}
					aria-hidden="true"
					className="pointer-events-none absolute inset-0 h-full w-full"
					fill="none"
					strokeWidth="1.5"
					opacity="0.7"
				/>
			)}
			{children}
			{addSource && (
				<div
					className="source-slot"
					style={{ gridRow: 1, gridColumn: sourceColumn }}
				>
					{addSource}
				</div>
			)}
		</div>
	);
}
