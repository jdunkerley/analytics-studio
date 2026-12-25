import type { DocumentCard } from "./cards";

/** One card in detail. It shows the last confirmed result, and says so once that is stale. */
export function Inspector({
	card: { name, source, preview, diagnostic },
	stale,
}: {
	card: DocumentCard;
	stale: boolean;
}) {
	const age = stale && " · Stale";
	return (
		<aside aria-label="Inspector" className="inspector">
			<h2>{name}</h2>
			<code>{source.expression}</code>
			{diagnostic ? (
				<p className="diagnostic whitespace-pre-wrap">{diagnostic}</p>
			) : source.blocked ? (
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
