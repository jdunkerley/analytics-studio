import Papa from "papaparse";

export const inputLimit = 5 * 1024 * 1024;
export const workflowLimit = 2_000_000;
// Allow six bytes per escaped control character plus the JSON field itself.
export const projectLimit = workflowLimit + 6 * inputLimit + ',"tsv":""'.length;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

// Compare significant digits at the boundary where double rounding can
// hide a fractional excess. The rounded magnitude already fixes the scale.
function outsideRange(value: string) {
	const magnitude = Math.abs(Number(value));
	if (magnitude > Number.MAX_SAFE_INTEGER) return true;
	if (magnitude !== 0 && magnitude !== Number.MAX_SAFE_INTEGER) return false;
	const digits = (value.split(/[eE]/, 1)[0] ?? "")
		.replace(/^[+-]/, "")
		.replace(".", "")
		.replace(/^0+/, "");
	if (magnitude === 0) return digits.length > 0;
	const limit = String(Number.MAX_SAFE_INTEGER);
	const whole = digits.slice(0, limit.length).padEnd(limit.length, "0");
	return (
		whole > limit ||
		(whole === limit && /[1-9]/.test(digits.slice(limit.length)))
	);
}

// Only a quote at the start of a field opens a quoted cell.
function recordsText(text: string, delimiter: string) {
	let quoted = false;
	let row = 1;
	let width = 1;
	let start = 0;
	const parts: string[] = [];
	for (let i = 0; i < text.length; i++) {
		if (text[i] === '"') {
			if (quoted && text[i + 1] === '"') i++;
			else if (quoted) {
				quoted = false;
				if (
					delimiter === "," &&
					i + 1 < text.length &&
					!/[,\r\n]/.test(text.charAt(i + 1))
				)
					throw new Error(
						"Row " + row + " — unexpected character after closing quote.",
					);
			} else if (
				i === 0 ||
				text[i - 1] === delimiter ||
				/[\r\n]/.test(text.charAt(i - 1))
			)
				quoted = true;
			else if (delimiter === ",")
				throw new Error(
					"Row " + row + " — unexpected quote in unquoted field.",
				);
			continue;
		}
		if (quoted) continue;
		if (text[i] === delimiter && ++width > 50)
			throw new Error("Row " + row + " exceeds 50 columns.");
		if (text[i] === "\r" || text[i] === "\n") {
			row++;
			width = 1;
		}
		if (text[i] !== "\r") continue;
		parts.push(text.slice(start, i), "\n");
		if (text[i + 1] === "\n") i++;
		start = i + 1;
		if (parts.length > 20002) throw new Error("Use at most 10,000 data rows.");
	}
	return (parts.join("") + text.slice(start)).replace(/\n$/, "");
}

export async function readCsv(file: File) {
	if (file.size > inputLimit) throw new Error("Choose a CSV file up to 5 MiB.");
	const bytes = await file.arrayBuffer();
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
			bytes,
		);
	} catch {
		throw new Error("Choose a UTF-8 CSV file.");
	}
}

export function parseRecords(text: string, format: "tsv" | "csv" = "tsv") {
	if (
		text.length > inputLimit ||
		new TextEncoder().encode(text).length > inputLimit
	)
		throw new Error("Use at most 5 MiB of UTF-8 data.");
	const records: string[][] = [];
	const delimiter = format === "csv" ? "," : "\t";
	const data = recordsText(text.replace(/^\uFEFF/, ""), delimiter);
	if (!data) throw new Error("Include a header and at least one data row.");
	Papa.parse<string[]>(data, {
		delimiter,
		newline: "\n",
		fastMode: false,
		step({ data: cells, errors }) {
			const row = records.length + 1;
			if (errors.length) throw new Error(`Row ${row} — ${errors[0]?.message}`);
			if (cells.length > 50) throw new Error(`Row ${row} exceeds 50 columns.`);
			if (row > 10001) throw new Error("Use at most 10,000 data rows.");
			const width = records[0]?.length;
			if (width && cells.length !== width)
				throw new Error(
					"Row " +
						row +
						" — expected " +
						width +
						" cells, found " +
						cells.length +
						".",
				);
			records.push(cells);
		},
	});
	const header = records.shift()?.map((value) => value.trim());
	if (
		!header?.length ||
		header.some((label) => !label) ||
		new Set(header).size !== header.length
	)
		throw new Error("Use unique, nonempty column names in row 1.");
	if (!records.length)
		throw new Error("Include at least one data row below the header.");
	return { header, records };
}
export function parseTable(text: string, format: "tsv" | "csv" = "tsv") {
	const { header, records } = parseRecords(text, format);
	const columns = header.map((label, i) => {
		let seen = false;
		let numeric = true;
		records.forEach((row, index) => {
			const value = row[i]?.trim();
			if (!value) return;
			seen = true;
			if (!decimal.test(value)) {
				numeric = false;
				return;
			}
			if (outsideRange(value)) {
				if (label === "Trips")
					throw new Error(
						"Row " +
							(index + 2) +
							" — Trips is outside the supported numeric range.",
					);
				numeric = false;
			}
		});
		return { id: String(i), label, type: numeric && seen ? "Number" : "Text" };
	});
	const rows = records.map((record, i) => ({
		id: String(i),
		cells: record.map((cell, j) =>
			!cell.trim() ? null : columns[j]?.type === "Number" ? Number(cell) : cell,
		),
	}));
	return {
		columns,
		rows,
		...(format === "csv" ? { csv: text } : { tsv: text }),
	};
}
