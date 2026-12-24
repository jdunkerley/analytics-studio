import type {
	ArgumentEditor,
	ArgumentForm,
	FormSelection,
} from "@analytics-studio/sdk";

const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
function numberToken(value: string) {
	if (!decimal.test(value) || !Number.isFinite(Number(value))) return;
	return value.startsWith("-") ? "(" + value + ")" : value;
}
// Read back only forms that the adapter can reproduce exactly.
export function conditions(
	editor: ArgumentEditor,
	current: string,
): ArgumentForm | undefined {
	const vector = editor.kind === "list";
	const item = vector ? editor.item : editor;
	if (item?.kind !== "single") return;
	const shapes = item.choices.flatMap((c) => {
		if (!/^\.\.[A-Z]\w*$/.test(c.value) || !c.parameters.length) return [];
		if (c.parameters.some((p) => p.editor?.kind !== "single" || p.message))
			return [];
		const fields = c.parameters.map((p) => {
			const entries = p.editor?.kind === "single" ? p.editor.choices : [];
			const numeric = entries.some(
				(o) =>
					o.value === "0" &&
					o.label === "<Number Value>" &&
					!o.parameters.length,
			);
			const options = entries
				.filter(
					(o) =>
						!o.parameters.length &&
						(!o.label.startsWith("<") ||
							o.value.startsWith("'") ||
							o.value.startsWith("(..Name ") ||
							(o.value.startsWith('"') && o.value !== '""')) &&
						o.value,
				)
				.map(({ label, value }) => ({ label, value }));
			return { name: p.name, numeric, options };
		});
		return [
			{
				value: c.value,
				label:
					c.label === c.value ? c.value.slice(2).replaceAll("_", " ") : c.label,
				fields,
			},
		];
	});
	// Empty column lists still describe saved conditions, but cannot be applied.
	const choices = shapes.filter((c) =>
		c.fields.every((f) => f.numeric || f.options.length),
	);
	function encode({ choice, values }: FormSelection) {
		const option = choices.find((o) => o.value === choice);
		if (!option || option.fields.length !== values.length) return;
		const tokens = option.fields.map((f, i) => {
			const v = values[i] ?? "";
			return f.options.some((o) => o.value === v)
				? v
				: f.numeric
					? numberToken(v)
					: undefined;
		});
		if (tokens.some((t) => !t)) return;
		const code = "(" + choice + " " + tokens.join(" ") + ")";
		return vector ? "[" + code + "]" : code;
	}
	let obsolete = false;
	function read(): FormSelection | undefined {
		const body = vector ? current.slice(1, -1) : current;
		for (const c of shapes) {
			const start = "(" + c.value + " ";
			if (!body.startsWith(start)) continue;
			let rest = body.slice(start.length, -1);
			const values: string[] = [];
			const tokens: string[] = [];
			let absent = false;
			for (const f of c.fields) {
				const match = f.options.find(
					(o) => rest === o.value || rest.startsWith(o.value + " "),
				);
				// Only recognize missing column literals in the adapter's canonical spelling.
				const column = vector
					? /^(?:'(?:[^'\\\r\n]|\\.)*'|"[^"\r\n]*")(?= |$)/
					: /^\(\.\.Name (?:'(?:[^'\\\r\n]|\\.)*'|"[^"\r\n]*")\)(?= |$)/;
				const missing = !match && column.exec(rest)?.[0];
				const token = match?.value || missing || rest.split(" ", 1)[0] || "";
				const v =
					!match && !missing && token.startsWith("(")
						? token.slice(1, -1)
						: token;
				if (!match && !missing && (!f.numeric || numberToken(v) !== token))
					break;
				if (missing) absent = true;
				tokens.push(token);
				values.push(v);
				rest = rest.slice(token.length + 1);
			}
			if (absent && tokens.length === c.fields.length) {
				const code = start + tokens.join(" ") + ")";
				if (current === (vector ? "[" + code + "]" : code)) obsolete = true;
				continue;
			}
			const selected = { choice: c.value, values };
			if (encode(selected) === current) return selected;
		}
	}
	const selected = read();
	if (!choices.length && !obsolete) return;
	return { choices, selected, obsolete, encode };
}
