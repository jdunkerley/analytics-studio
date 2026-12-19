import { useState } from "react";

interface TableProps {
	columns: readonly { id: string; label: string }[];
	rows: readonly { id: string; cells: readonly (string | number | null)[] }[];
	rowCount: number;
	profiles: readonly {
		missing: number;
		distinct: number;
		minimum: number | null;
		maximum: number | null;
		mean: number | null;
	}[];
}

export function DataTable({
	label,
	columns,
	rows,
	rowCount,
	profiles,
	stale,
}: TableProps & { label: string; stale?: boolean }) {
	const [profile, setProfile] = useState(false);
	return (
		<>
			<div className="flex items-center justify-between gap-2 px-4 pt-2 text-xs text-muted">
				<span>
					{profile ? `All ${rowCount}` : `${rows.length} of ${rowCount}`}{" "}
					{rowCount === 1 ? "row" : "rows"} · {stale ? "Stale" : "Current"}
				</span>
				<button
					type="button"
					className="disclosure aria-pressed:bg-teal-50 aria-pressed:text-brand"
					aria-label={`Profile for ${label}`}
					aria-pressed={profile}
					onClick={() => setProfile(!profile)}
				>
					Profile
				</button>
			</div>
			<div className="max-h-72 overflow-auto">
				{profile ? (
					<table
						aria-label={`Column profile for ${label}`}
						className="w-full text-sm tabular-nums"
					>
						<thead>
							<tr>
								<th scope="col">Column</th>
								{["Missing", "Distinct", "Min", "Max", "Mean"].map((title) => (
									<th key={title} scope="col" className="px-2">
										{title}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{columns.map((column, i) => {
								const stats = profiles[i];
								if (!stats) return null;
								return (
									<tr key={column.id}>
										<th scope="row">{column.label}</th>
										<td className="px-2">{stats.missing}</td>
										<td className="px-2">{stats.distinct}</td>
										{(["minimum", "maximum", "mean"] as const).map((key) => (
											<td key={key} className="px-2">
												{stats[key] === null ? (
													<span title="Unavailable">
														<span className="sr-only">Unavailable</span>—
													</span>
												) : (
													String(stats[key])
												)}
											</td>
										))}
									</tr>
								);
							})}
						</tbody>
					</table>
				) : (
					<table aria-label={label} className="w-full text-sm tabular-nums">
						<thead>
							<tr>
								{columns.map((column) => (
									<th key={column.id} scope="col">
										{column.label}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => (
								<tr key={row.id}>
									{columns.map((column, i) => (
										<td key={column.id}>
											{row.cells[i] ?? (
												<span className="italic text-muted">Missing</span>
											)}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				)}
			</div>
		</>
	);
}
