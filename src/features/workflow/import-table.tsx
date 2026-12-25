import type { TableImport } from "@analytics-studio/sdk";
import { useRef, useState } from "react";
import { readCsv } from "@/import-table";

// Textarea offsets count CRLF as one character.
function rawOffset(text: string, offset: number) {
	for (let i = 0; i < offset; i++) {
		if (text[i] === "\r" && text[i + 1] === "\n") {
			offset++;
			i++;
		}
	}
	return offset;
}

// Joining a lone CR to an LF would collapse two visible breaks into one.
function joinText(left: string, right: string) {
	return left.endsWith("\r") && right.startsWith("\n")
		? left + "\r" + right
		: left + right;
}

function editText(raw: string, next: string, caret: number) {
	if (!raw.includes("\r")) return next;
	const previous = raw.replace(/\r\n?/g, "\n");
	// The caret lands immediately after the replacement. Preserve the
	// suffix first so identical rows on either side stay distinguishable.
	let end = previous.length,
		to = next.length;
	while (end > 0 && to > caret && previous[end - 1] === next[to - 1]) {
		end--;
		to--;
	}
	let start = 0;
	while (start < end && start < to && previous[start] === next[start]) start++;
	return joinText(
		joinText(raw.slice(0, rawOffset(raw, start)), next.slice(start, to)),
		raw.slice(rawOffset(raw, end)),
	);
}

export function ImportTable({
	paste,
	csv,
	example,
	busy,
	accept,
}: {
	paste?: (text: string) => TableImport;
	csv?: (text: string) => TableImport;
	/** A table that the project could take, for the empty field. */
	example?: string;
	busy: boolean;
	accept: (preview: TableImport) => void;
}) {
	const [text, setText] = useState("");
	const [preview, setPreview] = useState<TableImport>();
	const [error, setError] = useState("");
	const [mode, setMode] = useState<"paste" | "csv">();
	const read = useRef(0);
	const [loading, setLoading] = useState(false);
	function reset() {
		read.current++;
		setLoading(false);
		setError("");
		setPreview(undefined);
	}
	return (
		<div className="my-4 rounded-lg border border-line p-3">
			<div className="flex gap-2">
				{(["paste", "csv"] as const).map(
					(kind) =>
						(kind === "csv" ? csv : paste) && (
							<button
								key={kind}
								className="disclosure aria-pressed:bg-brand aria-pressed:text-white"
								type="button"
								disabled={busy}
								aria-pressed={mode === kind}
								onClick={() => {
									reset();
									setMode(mode === kind ? undefined : kind);
								}}
							>
								{kind === "csv" ? "Import CSV" : "Paste table"}
							</button>
						),
				)}
			</div>
			{mode && (
				<fieldset disabled={busy} className="mt-2 space-y-2">
					<p className="text-xs text-muted">
						{mode === "csv"
							? "Choose a local UTF-8 file with a header and comma-separated cells."
							: "Include a header and tab-separated cells."}{" "}
						Blank cells count as missing. Up to 10,000 rows, 50 columns and 5
						MiB.
					</p>
					{mode === "csv" && csv && (
						<label className="block font-semibold">
							CSV file
							<input
								className="mt-2 block w-full rounded-lg border border-line p-3 font-normal file:mr-3 file:cursor-pointer file:font-semibold file:text-brand"
								type="file"
								accept=".csv,text/csv"
								onChange={async (e) => {
									reset();
									const field = e.currentTarget;
									const file = field.files?.[0];
									if (!file) return;
									const id = read.current;
									setLoading(true);
									try {
										const contents = await readCsv(file);
										if (field.isConnected && id === read.current)
											setPreview(csv(contents));
									} catch (reason) {
										if (id === read.current) {
											field.value = "";
											setError(
												reason instanceof Error
													? reason.message
													: "Could not read CSV.",
											);
										}
									} finally {
										if (id === read.current) setLoading(false);
									}
								}}
							/>
						</label>
					)}
					{loading && <p role="status">Reading CSV…</p>}
					{mode === "paste" && paste && (
						<>
							<textarea
								aria-label="Table data"
								placeholder={example}
								rows={4}
								className="w-full rounded border border-line p-2 font-mono text-xs"
								value={text.replace(/\r\n?/g, "\n")}
								onPaste={(event) => {
									const field = event.currentTarget;
									const raw = event.clipboardData.getData("text/plain");
									// Even an LF-only replacement can change invisible CRLF bytes.
									if (!raw || (!raw.includes("\r") && !text.includes("\r")))
										return;
									event.preventDefault();
									const start = rawOffset(text, field.selectionStart);
									const end = rawOffset(text, field.selectionEnd);
									const next = joinText(
										joinText(text.slice(0, start), raw),
										text.slice(end),
									);
									const caret =
										field.selectionStart + raw.replace(/\r\n?/g, "\n").length;
									field.value = next.replace(/\r\n?/g, "\n");
									field.setSelectionRange(caret, caret);
									setText(next);
									setPreview(undefined);
									setError("");
								}}
								onChange={(event) => {
									setText(
										editText(
											text,
											event.target.value,
											event.target.selectionEnd,
										),
									);
									setPreview(undefined);
									setError("");
								}}
							/>
							<button
								type="button"
								disabled={!text}
								onClick={() => {
									try {
										setPreview(paste(text));
										setError("");
									} catch (reason) {
										setError(
											reason instanceof Error
												? reason.message
												: "Check the table.",
										);
									}
								}}
							>
								Preview table
							</button>
						</>
					)}
					{error && <p role="alert">{error}</p>}
					{preview && (
						<>
							<p>
								{preview.rows.length}{" "}
								{preview.rows.length === 1 ? "row" : "rows"} ·{" "}
								{preview.columns.length}{" "}
								{preview.columns.length === 1 ? "column" : "columns"}
							</p>
							<div className="max-h-52 overflow-auto">
								<table aria-label="Import preview" className="w-full text-xs">
									<thead>
										<tr>
											{preview.columns.map((c) => (
												<th key={c.label}>
													{c.label}
													<div className="text-brand">{c.type}</div>
												</th>
											))}
										</tr>
									</thead>
									<tbody>
										{preview.rows.slice(0, 5).map((row) => (
											<tr key={row.id}>
												{preview.columns.map((c, i) => (
													<td className="max-w-48 truncate" key={c.label}>
														{row.cells[i] ?? "Missing"}
													</td>
												))}
											</tr>
										))}
									</tbody>
								</table>
							</div>
							{preview.note && <p>{preview.note}</p>}
							<button
								className="bg-brand"
								type="button"
								onClick={() => accept(preview)}
							>
								Use table
							</button>
						</>
					)}
				</fieldset>
			)}
		</div>
	);
}
