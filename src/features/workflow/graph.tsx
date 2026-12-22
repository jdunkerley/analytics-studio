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
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import { changeStep } from "./graph-edit";

type LayoutStep = Pick<Step, "id" | "bindings">;
// Snapshots may list consumers first. Only the row passes need dependency
// order. Keep the original sequence for column ties and keyboard navigation.
function dependencyOrder(steps: readonly LayoutStep[]) {
	const consumers = new Map<string, LayoutStep[]>();
	for (const step of steps) consumers.set(step.id, []);
	const pending = new Map<LayoutStep, number>();
	const ready: LayoutStep[] = [];
	for (const step of steps) {
		let count = 0;
		for (const { stepId } of step.bindings ?? []) {
			if (!stepId) continue;
			const uses = consumers.get(stepId);
			if (!uses) continue;
			uses.push(step);
			count++;
		}
		if (count) pending.set(step, count);
		else ready.push(step);
	}
	for (const producer of ready) {
		for (const consumer of consumers.get(producer.id) ?? []) {
			const remaining = (pending.get(consumer) ?? 0) - 1;
			if (remaining === 0) {
				pending.delete(consumer);
				ready.push(consumer);
			} else pending.set(consumer, remaining);
		}
	}
	// Leave cyclic components out of row scheduling. Their cards still
	// render in the default row instead of following a cycle indefinitely.
	return ready;
}

export function streamLayout(steps: readonly LayoutStep[]) {
	const dependencies = dependencyOrder(steps);
	const rows = new Map<string, number>();
	const primary = new Map<string, string>();
	const index = new Map(steps.map((step, i) => [step.id, i]));
	for (const step of dependencies) {
		let row = 1;
		const parent = step.bindings?.find(
			(input) => input.kind === "table",
		)?.stepId;
		if (parent) primary.set(step.id, parent);
		for (const input of step.bindings ?? []) {
			if (!input.stepId) continue;
			row = Math.max(row, (rows.get(input.stepId) ?? 0) + 1);
		}
		rows.set(step.id, row);
	}

	// Carry an output's priority back along its primary path. An earlier
	// declaration on that path keeps its place when the output is extended.
	// Shared inputs take their priority from their consumers instead.
	const deadlines = new Map<string, number>();
	const main = new Map<string, number>();
	const secondary = new Map<string, number>();
	const sideRows = new Map<string, number>();
	// Integer ranks follow declaration order. Half steps put secondary
	// chains just after the streams they feed, even if later anchored.
	const priority = (id: string) => main.get(id) ?? steps.length;
	const order = (id: string) =>
		main.get(id) ?? secondary.get(id) ?? steps.length;
	for (const step of dependencies.reverse()) {
		const { id } = step;
		const deadline = deadlines.get(id);
		const parent = primary.get(id);
		const anchored = deadline === undefined || main.has(id);
		if (anchored) {
			// A preview anchors rows, but the chain still belongs beside its
			// first use. At a rejoin the earlier main path owns the common stem.
			const side = secondary.get(id);
			let own = index.get(id) ?? steps.length;
			if (side !== undefined && priority(id) >= side) {
				// If the preview pulls this chain up, leave existing streams
				// on that row in front of the newly arrived cards.
				own = sideRows.get(id) === rows.get(id) ? side : steps.length;
			}
			main.set(id, Math.min(own, priority(id)));
		} else {
			rows.set(id, deadline);
		}
		const before = (rows.get(id) ?? 1) - 1;
		// A new preview can change the main rank of a secondary join.
		// Its other inputs still serve the earlier use of that join.
		const earliestUse = Math.min(priority(id), secondary.get(id) ?? Infinity);
		for (const { stepId } of step.bindings ?? []) {
			if (!stepId) continue;
			const followsMain = anchored && stepId === parent;
			if (followsMain) {
				main.set(stepId, Math.min(priority(id), priority(stepId)));
			}
			// Carry secondary use through the entire chain, even when a
			// preview now follows its last step.
			const rank = followsMain
				? secondary.get(id)
				: Math.floor(earliestUse) + 0.5;
			if (rank !== undefined) {
				const row = followsMain ? (sideRows.get(id) ?? 1) - 1 : before;
				sideRows.set(stepId, Math.min(row, sideRows.get(stepId) ?? Infinity));
				secondary.set(
					stepId,
					Math.min(rank, secondary.get(stepId) ?? Infinity),
				);
			}
			deadlines.set(stepId, Math.min(before, deadlines.get(stepId) ?? before));
		}
	}

	// Prefer the earliest stream served, including secondary continuations.
	const positions = new Map<string, { gridRow: number; gridColumn: number }>();
	const ordered = steps.map(({ id, bindings }) => ({
		id,
		bindings,
		gridRow: rows.get(id) ?? 1,
	}));
	ordered.sort(
		(a, b) =>
			a.gridRow - b.gridRow ||
			order(a.id) - order(b.id) ||
			Number(primary.has(b.id)) - Number(primary.has(a.id)),
	);
	// Decide which main child would keep the column before considering
	// side branches. A losing main child cannot reserve a gap.
	const mainChild = new Map<string, string>();
	for (const { id } of ordered) {
		const parent = primary.get(id);
		if (!parent || !main.has(id)) continue;
		const best = mainChild.get(parent);
		if (!best || order(id) < order(best)) mainChild.set(parent, id);
	}
	const continuation = new Map<string, string>();
	for (const { id, gridRow } of ordered) {
		const parent = primary.get(id);
		if (!parent) continue;
		const best = mainChild.get(parent);
		// A side branch below that landing can reuse the column later.
		if (best && gridRow > (rows.get(best) ?? 1)) continue;
		const current = continuation.get(parent);
		if (!current || order(id) < order(current)) continuation.set(parent, id);
	}
	// Reserve both the gap and the landing cell for the chosen child.
	const reserved = new Map<number, { through: number; child?: string }>();
	for (const { id, gridRow, bindings } of ordered) {
		const parent = primary.get(id);
		let gridColumn = parent ? (positions.get(parent)?.gridColumn ?? 1) : 1;
		while (true) {
			const slot = reserved.get(gridColumn);
			if (!slot || slot.through < gridRow || slot.child === id) break;
			// A literal primary has no upstream card to reserve its column.
			// It may preempt a preview of its own input only.
			const producer = slot.child && primary.get(slot.child);
			if (
				!parent &&
				slot.child &&
				slot.through === gridRow &&
				priority(id) < priority(slot.child) &&
				producer &&
				bindings?.some((input) => input.stepId === producer)
			)
				break;
			gridColumn++;
		}
		const child = continuation.get(id);
		reserved.set(
			gridColumn,
			child
				? { through: rows.get(child) ?? gridRow, child }
				: { through: gridRow },
		);
		positions.set(id, { gridRow, gridColumn });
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
	step: Step | Pick<Step, "name" | "id" | "bindings">;
	steps: readonly Step[];
	session?: WorkflowSession;
}) {
	const inline = useContext(Calls)?.list.find(
		(c) => c.id === step.id && c.existing,
	)?.op.arguments;
	const scalar = step.bindings?.find(
		(b) =>
			b.kind === "scalar" &&
			!inline?.some((a) => (a.portId ?? a.label) === b.argument),
	);
	const trigger = useRef<HTMLButtonElement>(null);
	return (
		<>
			<div className="ports">
				{step.bindings?.map((binding) => {
					const producer = steps.find((s) => s.id === binding.stepId);
					if (!producer) return null;
					const member =
						"member" in step
							? step.member?.argument === binding.argument
							: !("result" in step) && binding.argument === "self";
					return (
						<button
							type="button"
							key={binding.argument}
							className={member ? "port" : "port parameter"}
							data-argument={binding.argument}
							data-source={producer.id}
							data-receiver={member ? true : undefined}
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
			{scalar && "result" in step && session?.canReconnect && (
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
	steps: readonly LayoutStep[];
	children: ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const paths = useRef<SVGSVGElement>(null);
	const cells = [...streamLayout(steps).values()];
	const columns = Math.max(1, ...cells.map((p) => p.gridColumn));
	const sourceColumn =
		1 +
		Math.max(
			0,
			...cells
				.filter((cell) => cell.gridRow === 1)
				.map((cell) => cell.gridColumn),
		);
	const extra = !!addSource && sourceColumn > columns;
	const connected =
		!!addSource || steps.length > 1 || steps.some((s) => s.bindings?.length);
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
