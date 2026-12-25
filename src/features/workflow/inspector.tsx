import type { SessionState } from "@analytics-studio/sdk";
import { inputText } from "./cards";
import type { CanvasNode } from "./workflow-canvas";

/** One card in detail. It shows the last confirmed result, and says so once that is stale.
 * A card without an expression shows its type and inputs instead. */
export function Inspector({
	card: { id, name, source, preview, diagnostic },
	state: { graph, capabilities },
	stale,
}: {
	card: CanvasNode;
	state: Pick<SessionState, "graph" | "capabilities">;
	stale: boolean;
}) {
	const age = stale && " · Stale";
	const node = graph.nodes.find((n) => n.id === id);
	return (
		<aside aria-label="Inspector" className="inspector">
			<h2>{name}</h2>
			{source ? (
				<code>{source.expression}</code>
			) : (
				<>
					<strong>{node?.label ?? node?.outputs[0]?.type}</strong>
					{!!node?.inputs.length && (
						<ul aria-label="Inputs">
							{node.inputs.map((port) => (
								<li key={port.id}>
									{port.id} · {inputText(port, graph.nodes)}
								</li>
							))}
						</ul>
					)}
				</>
			)}
			{diagnostic ? (
				<p className="diagnostic whitespace-pre-wrap">{diagnostic}</p>
			) : !capabilities.execution ? (
				<p>This project has no results.</p>
			) : source?.blocked ? (
				<p>Missing input</p>
			) : !preview ? (
				<p>Result unavailable</p>
			) : preview.kind === "scalar" ? (
				<p>
					{preview.value}
					{age}
				</p>
			) : (
				<>
					<p>
						{preview.rowCount} rows{age}
					</p>
					{preview.columns.map((column, i) => {
						const p = preview.profiles[i];
						return (
							p && (
								<div key={column.id}>
									<strong>{column.label}</strong>
									<p>
										{p.distinct} distinct · {p.missing} missing
									</p>
									{p.mean !== null && (
										<p>
											Mean {p.mean} · Min {p.minimum} · Max {p.maximum}
										</p>
									)}
								</div>
							)
						);
					})}
				</>
			)}
		</aside>
	);
}
