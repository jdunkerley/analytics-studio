interface DataTableProps {
	label: string;
	columns: readonly { readonly id: string; readonly label: string }[];
	rows: readonly {
		readonly id: string;
		readonly cells: readonly (string | number)[];
	}[];
}

export function DataTable({ label, columns, rows }: DataTableProps) {
	return (
		<div className="overflow-x-auto">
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
								<td key={column.id}>{row.cells[i]}</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
