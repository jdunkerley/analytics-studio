import type {
	InputBinding,
	Step,
	WorkflowSession,
} from "@analytics-studio/sdk";
import {
	type ReactNode,
	type RefObject,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

export function streamLayout(steps: readonly Step[]) {
	const positions = new Map<string, { gridRow: number; gridColumn: number }>();
	if (!steps.some((s) => s.bindings?.length)) return positions;
	const sources = steps.filter((s) => !s.bindings?.length);
	for (const kind of ["table", "scalar"]) {
		for (const step of sources.filter((s) => s.result.kind === kind)) {
			positions.set(step.id, { gridRow: 1, gridColumn: positions.size + 1 });
		}
	}
	const lastRow = new Map<number, number>();
	for (const step of steps) {
		if (!step.bindings?.length) continue;
		const table = step.bindings.find((b) => b.kind === "table")?.stepId;
		const gridColumn = positions.get(table ?? "")?.gridColumn ?? 1;
		const gridRow =
			1 +
			Math.max(
				lastRow.get(gridColumn) ?? 1,
				...step.bindings.map(
					(b) => positions.get(b.stepId ?? "")?.gridRow ?? 0,
				),
			);
		lastRow.set(gridColumn, gridRow);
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
				className="disclosure"
				aria-label={`Reconnect ${binding.argument} for ${step.name}`}
				onClick={() => setOpen(true)}
			>
				Reconnect
			</button>
		);
	return (
		<form
			className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2 text-sm"
			onSubmit={async (e) => {
				e.preventDefault();
				const form = e.currentTarget;
				const literal = String(new FormData(form).get("literal") ?? "");
				const submission = session.change({
					id: step.id,
					name: step.name,
					reconnect: {
						argument: binding.argument,
						...(target ? { stepId: target } : { literal }),
					},
				});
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
					if (!producer)
						return (
							<span
								key={binding.argument}
								data-kind={binding.kind}
								className="port"
							>
								{binding.argument} · {binding.literal}
							</span>
						);
					return (
						<button
							type="button"
							key={binding.argument}
							className="port"
							data-source={producer.id}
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
							{binding.argument} · {producer.name}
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

export function Graph({
	steps,
	children,
}: {
	steps: readonly Step[];
	children: ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const paths = useRef<SVGSVGElement>(null);
	const sources = steps.filter((s) => !s.bindings?.length);
	const connected = steps.some((s) => s.bindings?.length);
	useLayoutEffect(() => {
		const graph = root.current,
			svg = paths.current;
		if (!steps.some((step) => step.bindings?.length) || !graph || !svg) return;
		const cards = Array.from(
			graph.querySelectorAll<HTMLElement>("[data-node]"),
		);
		const ports = Array.from(
			graph.querySelectorAll<HTMLElement>("[data-source]"),
		);
		function draw() {
			if (!graph || !svg) return;
			const bounds = graph.getBoundingClientRect();
			const wires = ports.map((port) => {
				const from = cards
					.find((c) => c.dataset.node === port.dataset.source)
					?.getBoundingClientRect();
				const to = port.getBoundingClientRect();
				if (!from) return null;
				// The table receiver occupies the first of two equal port slots.
				const x = from.left + from.width / 4 - bounds.left;
				const y = from.bottom - bounds.top;
				const end = to.left + to.width / 2 - bounds.left;
				const bottom = to.top - bounds.top;
				const path = document.createElementNS(
					"http://www.w3.org/2000/svg",
					"path",
				);
				path.dataset.producer = port.dataset.source;
				path.setAttribute(
					"stroke",
					port.dataset.kind === "scalar" ? "#7360c8" : "#087c71",
				);
				path.setAttribute(
					"d",
					`M ${x} ${y} V ${bottom - 52} C ${x} ${bottom - 12} ${end} ${bottom - 40} ${end} ${bottom}`,
				);
				return path;
			});
			svg.replaceChildren(...wires.filter((w) => w !== null));
		}
		draw();
		const observer = new ResizeObserver(draw);
		for (const el of [graph, ...cards, ...ports]) observer.observe(el);
		return () => observer.disconnect();
	}, [steps]);
	return (
		<div
			ref={root}
			className={connected ? "stream-graph" : "mx-auto max-w-xl px-5 py-10"}
			style={
				connected
					? {
							gridTemplateColumns: `repeat(${sources.length},minmax(360px,1fr))`,
							maxWidth: sources.length * 560,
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
					strokeWidth="2"
				/>
			)}
			{children}
		</div>
	);
}
