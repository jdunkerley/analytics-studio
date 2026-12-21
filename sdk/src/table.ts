export type Cell = string | number | null;
export interface Row {
	readonly id: string;
	readonly cells: readonly Cell[];
}
export interface Column {
	readonly id: string;
	readonly label: string;
}
export interface ColumnProfile {
	readonly missing: number;
	readonly distinct: number;
	readonly minimum: number | null;
	readonly maximum: number | null;
	readonly mean: number | null;
}
export interface TablePreview {
	readonly kind: "table";
	readonly columns: readonly Column[];
	readonly rows: readonly Row[];
	readonly rowCount: number;
	readonly profiles: readonly ColumnProfile[];
}
// Every finite binary64 value is an integer multiple of 2^-1074.
// Accumulate those units exactly so opposite extremes can cancel in any order.
function mean(rows: readonly Row[], index: number, count: number) {
	const bits = new DataView(new ArrayBuffer(8));
	const hiddenBit = 1n << 52n;
	let sum = 0n;
	for (const row of rows) {
		const cell = row.cells[index];
		if (typeof cell !== "number") continue;
		bits.setFloat64(0, Math.abs(cell));
		const raw = bits.getBigUint64(0);
		const exponent = raw >> 52n;
		const fraction = raw & (hiddenBit - 1n);
		// Subnormals have no implicit leading bit and already use the smallest unit.
		const units =
			exponent === 0n ? fraction : (hiddenBit + fraction) << (exponent - 1n);
		sum += cell < 0 ? -units : units;
	}
	const magnitude = sum < 0n ? -sum : sum;
	const divisor = BigInt(count);
	// Keep up to 53 significant bits and round the exact quotient to nearest, ties to even.
	const shift = Math.max(0, (magnitude / divisor).toString(2).length - 53);
	const denominator = divisor << BigInt(shift);
	let significand = magnitude / denominator;
	const twiceRemainder = 2n * (magnitude % denominator);
	if (
		twiceRemainder > denominator ||
		(twiceRemainder === denominator && significand % 2n === 1n)
	)
		significand++;
	const result = Number(significand) * 2 ** (shift - 1074);
	return sum < 0n ? -result : result;
}
function previewCell(value: Cell): Cell {
	return typeof value === "number" && !Number.isFinite(value)
		? String(value)
		: value;
}
function profile(rows: readonly Row[], index: number): ColumnProfile {
	const values = new Set<Cell>();
	let missing = 0;
	let count = 0;

	let minimum = Infinity;
	let maximum = -Infinity;
	for (const row of rows) {
		const value = previewCell(row.cells[index] ?? null);
		if (value == null) {
			missing++;
			continue;
		}
		values.add(value);
		if (typeof value !== "number" || !Number.isFinite(value)) continue;
		count++;
		minimum = Math.min(minimum, value);
		maximum = Math.max(maximum, value);
	}
	const numeric = count > 0 && count === rows.length - missing;
	return {
		missing,
		distinct: values.size,
		minimum: numeric ? minimum : null,
		maximum: numeric ? maximum : null,
		mean: numeric ? mean(rows, index, count) : null,
	};
}

/** Adapters supply all rows here, and keep using the full input for downstream operations. */
export function tablePreview(
	columns: readonly Column[],
	rows: readonly Row[],
): TablePreview {
	return {
		kind: "table",
		columns,
		rowCount: rows.length,
		profiles: columns.map((_, index) => profile(rows, index)),
		rows: rows
			.slice(0, 100)
			.map(({ id, cells }) => ({ id, cells: cells.map(previewCell) })),
	};
}
