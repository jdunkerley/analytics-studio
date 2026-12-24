import { methodPointer } from "./discovery.mjs";
import {
	argumentCode,
	checkedText,
	loadTooling,
	textArgument,
	validateChoice,
} from "./graph.mjs";
import { displayValue } from "./literals.mjs";

function text(value) {
	if (typeof value !== "string") throw Error("Invalid widget text.");
	return value;
}
function extensions(group, depth = 0) {
	if (depth > 12) throw Error("Too many nested file groups.");
	return typeof group === "string"
		? [group]
		: group.extensions.flatMap((g) => extensions(g, depth + 1));
}
function namedPair(entry) {
	return (
		Array.isArray(entry) &&
		entry.length === 2 &&
		typeof entry[0] === "string" &&
		entry[0].length > 0
	);
}
const escapes = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };
/** An Enso text literal. Backticks would otherwise start an interpolation. */
function quote(value) {
	return (
		"'" +
		value.replace(
			// biome-ignore lint/suspicious/noControlCharactersInRegex: Column names can contain control characters.
			/[\\'`\u0000-\u001f]/g,
			(c) =>
				escapes[c] ??
				(c < " " ? "\\u{" + c.charCodeAt(0).toString(16) + "}" : "\\" + c),
		) +
		"'"
	);
}
function choice(label, value, parameters = []) {
	return { label, value, parameters };
}
const tooMany = "Too many choices to list. Type a value instead.";
// Keeps every choice of a 1,000-column table in a method with 17 column pickers.
const replyLimit = 2_000_000;
// The JSON around the label and the value of one choice.
const choiceOverhead = 42;
function takesParameters(values, depth = 0) {
	return (
		depth <= 12 &&
		Array.isArray(values) &&
		values.some(
			(c) => c?.parameters?.length > 0 || takesParameters(c?.value, depth + 1),
		)
	);
}
/** Cards have no control for the others, so there is nothing to explain. */
function shownOnCards(raw) {
	switch (raw?.constructor) {
		case "Single_Choice":
		case "Column_Name":
			return true;
		case "Order_By":
			return !raw.name_only;
		case "Vector_Editor":
			// A list becomes a condition when its choices take parameters.
			return (
				raw.item_editor?.constructor === "Single_Choice" &&
				takesParameters(raw.item_editor.values)
			);
	}
	return false;
}
/**
 * Newer replies name columns once, so a small reply can expand without limit.
 * Check the least they can take before building anything from them.
 */
function spend({ budget }, size) {
	if (size > budget.reply) refuse();
	work(budget, size);
	budget.reply -= size;
}
/** Work is never given back, so refused arguments cannot repeat it for ever. */
function work(budget, size) {
	if (size > budget.work) refuse();
	budget.work -= size;
}
function refuse() {
	throw Object.assign(Error(tooMany), { tooMany: true });
}
/** The columns of one table in a newer reply, or undefined if it sent none. */
function columnsFrom(raw, context) {
	const from = raw.from ?? "";
	if (typeof from !== "string") return;
	const { tables } = context;
	if (!tables.has(from)) {
		const source = Object.hasOwn(context.columns, from)
			? context.columns[from]
			: undefined;
		tables.set(
			from,
			Array.isArray(source?.names) &&
				source.names.every((n) => typeof n === "string") && {
					source,
					byKinds: new Map(),
				},
		);
	}
	const table = tables.get(from);
	if (!table) return;
	const { source, byKinds } = table;
	const kinds = Array.isArray(raw.kinds) ? raw.kinds : [];
	const wanted = kinds.length
		? [...columnKinds].filter((k) => kinds.includes(k))
		: undefined;
	const key = wanted?.join() ?? "all";
	if (!byKinds.has(key)) {
		work(context.budget, source.names.length);
		// Offer a column whose kind is unknown. Enso reports the mismatch.
		const names = source.names.filter((_, i) => {
			const kind = source.kinds?.[i];
			return !wanted || !columnKinds.has(kind) || wanted.includes(kind);
		});
		let size = 0;
		for (const name of names) size += 2 * name.length + choiceOverhead;
		byKinds.set(key, { first: source.names[0], names, size });
	}
	return byKinds.get(key);
}
const columnKinds = new Set([
	"Numeric",
	"Textual",
	"Logical",
	"Date_Only",
	"Date_And_Time",
	"Time_Only",
]);
const reference = (name) => "(..Name " + quote(name) + ")";
/** Newer engines name the table to choose columns from instead of listing them. */
function columnEditor(raw, depth, context) {
	const columns = columnsFrom(raw, context);
	spend(context, columns?.size ?? 0);
	const names = (value = quote) =>
		(columns?.names ?? []).map((name) => choice(name, value(name)));
	const list = (item, first, spell) => {
		let itemDefault = "''";
		if (first !== undefined) {
			spend(context, first.length);
			itemDefault = spell(first);
		}
		return { kind: "list", itemDefault, item };
	};
	const plain = () =>
		columns ? { kind: "single", choices: names() } : { kind: "text" };
	switch (raw.constructor) {
		case "Column_Name": {
			const extra = validChoices(
				raw.extra ?? [],
				depth,
				context,
				columns?.names.length,
			);
			if (!columns)
				return extra.length ? { kind: "single", choices: extra } : plain();
			if (raw.expression && columns.first !== undefined) {
				spend(context, columns.first.length);
				extra.push(
					choice(
						"<Expression>",
						"(expr " +
							quote("[" + columns.first.replaceAll("]", "]]") + "]") +
							")",
					),
				);
			}
			const listed = names(raw.reference ? reference : quote);
			return {
				kind: "single",
				choices: raw.columns_first
					? [...listed, ...extra]
					: [...extra, ...listed],
			};
		}
		case "Column_Names": {
			const flags = [];
			if (raw.regex) flags.push(choice("<Regular Expression>", "regex"));
			if (raw.by_type) flags.push(choice("<By Type>", "(..By_Type ..Integer)"));
			return columns || flags.length
				? { kind: "multiple", choices: [...flags, ...names()] }
				: plain();
		}
		case "Column_Vector":
			return list(plain(), columns?.names[0], quote);
		case "Order_By": {
			if (!columns) return list(plain());
			const item = raw.name_only
				? names(reference)
				: [
						choice("Name", "..Name", [{ name: "name", editor: plain() }]),
						choice("Index", "..Index", [
							{ name: "index", editor: { kind: "number" } },
						]),
					];
			return list({ kind: "single", choices: item }, columns.first, reference);
		}
	}
}
/** Skip broken choices, but report an argument left with nothing to offer. */
function validChoices(values, depth, context, others = 0) {
	const broken = Array.isArray(values) ? [] : [Error("Invalid choices.")];
	const offered = broken.length
		? []
		: choices(values, depth, { ...context, broken });
	if (broken.length && !offered.length && !others) throw broken[0];
	return offered;
}
function choices(values, depth, context, groups = []) {
	if (depth > 12) throw Error("Too many choice groups.");
	const labels = groups.reduce((total, g) => total + g.length, 0);
	return values.flatMap((c) => {
		try {
			if (Array.isArray(c.value))
				return choices(c.value, depth + 1, context, [...groups, text(c.label)]);
			// Every choice repeats the labels of its groups.
			spend(context, labels);
			return [
				{
					label: text(c.label ?? c.value),
					value: text(c.value),
					...(groups.length ? { groups } : {}),
					parameters: c.parameters
						.filter(namedPair)
						.map(([name, w]) =>
							argument(name, { widget: w }, depth + 1, context),
						),
				},
			];
		} catch (error) {
			if (error.tooMany) throw error;
			// One broken choice must not hide the others.
			context.broken.push(error);
			return [];
		}
	});
}
function editor(raw, depth, context) {
	if (raw === null) return null;
	if (depth > 12) throw Error("Widget nesting is too deep.");
	const props = {};
	if (raw.label != null) props.label = text(raw.label);
	switch (raw.display?.constructor) {
		case "Always":
			props.display = "always";
			break;
		case "When_Modified":
			props.display = "modified";
			break;
	}
	const { legacy } = context;
	switch (raw.constructor) {
		case "File_Browse":
			// Older engines send only whether the file must already exist.
			switch (
				legacy && !Object.hasOwn(raw, "action")
					? { true: "Open", false: "Save" }[JSON.stringify(raw.existing_only)]
					: raw.action
			) {
				case "Open":
					break;
				case "Save":
					return null;
				default:
					throw Error("Unsupported file action.");
			}
			return {
				...props,
				kind: "file",
				extensions: raw.file_types.flatMap((g) => extensions(g)),
			};
		case "Text_Input":
			return { ...props, kind: "text" };
		case "Numeric_Input":
			return { ...props, kind: "number" };
		case "Boolean_Input":
			return { ...props, kind: "boolean" };
		case "Vector_Editor":
			return {
				...props,
				kind: "list",
				itemDefault: text(raw.item_default),
				item: editor(raw.item_editor, depth + 1, context),
			};
		case "Single_Choice":
		case "Multiple_Choice": {
			return {
				...props,
				kind: raw.constructor === "Single_Choice" ? "single" : "multiple",
				choices: validChoices(raw.values, depth, context),
			};
		}
		case "Column_Name":
		case "Column_Names":
		case "Column_Vector":
		case "Order_By":
			return { ...props, ...columnEditor(raw, depth, context) };
		default:
			text(raw.constructor);
			// Studio has no matching control, so its basic editor stays in place.
			return null;
	}
}
function argument(name, result, depth, context) {
	const answer = { name: text(name), editor: null };
	try {
		if (result.resolver) {
			answer.dependencies = result.resolver.dependencies.map(text);
			answer.searchable = result.resolver.searchable === true;
		}
		const reason = result.error ?? result.unavailable;
		if (reason) answer.message = text(reason.message);
		else answer.editor = editor(result.widget, depth, context);
	} catch (error) {
		if (depth && error.tooMany) throw error;
		if (!error.tooMany) answer.message = "This argument editor is unavailable.";
		else if (shownOnCards(result.widget)) {
			answer.message = tooMany;
			answer.retryable = false;
		}
	}
	return answer;
}
/** Charge an argument its real size, or answer with a short refusal. */
function charge(arg, shown, budget) {
	const take = (answer) => {
		const size = JSON.stringify(answer).length + 1;
		if (size > budget.reply) return false;
		budget.reply -= size;
		return true;
	};
	if (take(arg)) return arg;
	const refusal = {
		name: arg.name,
		editor: null,
		...(shown && { message: tooMany, retryable: false }),
	};
	// Leave out even the refusal when nothing else fits.
	if (take(refusal)) return refusal;
}
/** Controls that cards cannot show take what the others leave. */
function chargeAll(items, budget, decode) {
	const answer = [];
	for (const shown of [true, false])
		for (const [i, item] of items.entries())
			if (item.shown === shown) {
				const arg = charge(decode(item), shown, budget);
				if (arg) answer[i] = { arg, shown };
			}
	return answer.filter(Boolean);
}
export function decodeWidgets(raw, types) {
	return decodeArguments(raw, types).map(({ arg }) => arg);
}
function decodeArguments(raw, types = new Map()) {
	const legacy = Array.isArray(raw);
	const entries = legacy ? raw : raw?.arguments;
	const budget = { reply: replyLimit, work: 10 * replyLimit };
	const context = {
		legacy,
		columns: (!legacy && raw?.columns) || {},
		tables: new Map(),
		budget,
	};
	if (!Array.isArray(entries)) throw Error("Invalid widget response.");
	const named = entries.filter(namedPair).map(([name, entry]) => {
		const w = legacy ? { widget: entry } : entry;
		return { name, w, shown: shownOnCards(w?.widget) };
	});
	return chargeAll(named, budget, ({ name, w }) => {
		const before = budget.reply;
		const arg = argument(name, w, 0, context);
		// Older engines annotate a file-compatible union with Text_Input.
		if (
			legacy &&
			!arg.message &&
			arg.editor?.kind === "text" &&
			types
				.get(name)
				?.split("|")
				.some((t) =>
					["File", "Standard.Base.System.File.File"].includes(t.trim()),
				)
		)
			arg.editor = { ...arg.editor, kind: "file", extensions: [] };
		// The estimate has served its purpose. The real size is charged instead.
		budget.reply = before;
		return arg;
	});
}

const queryModule = "Standard.Base.Metadata.Widget_Query";
export function widgetProtocol(session) {
	let confirmed = false;
	return () => {
		if (confirmed) return true;
		const snapshot = session.snapshot;
		if (!snapshot) throw Error("Widget suggestions temporarily unavailable.");
		// A library can arrive after the initial snapshot, including at the same version.
		confirmed = snapshot.entries.some(
			({ suggestion: s }) =>
				s.module === queryModule &&
				s.type === "method" &&
				s.name === "resolve_call" &&
				!s.fromCatalogue,
		);
		return confirmed;
	};
}
// Only descriptors resolved by the adapter can supply a method symbol.
export async function widgetRequest(
	descriptor,
	{
		modern = false,
		ids = {},
		search = "",
		typeDefaults = {},
		revision = "",
	} = {},
) {
	const method = descriptor[methodPointer];
	if (!method || !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(descriptor.name))
		throw Error("Unsupported method.");
	const { ast } = await loadTooling();
	const literal = (v) => ast.TextLiteral.new(text(v)).code();
	const names =
		"[" + descriptor.arguments.map((a) => literal(a.label)).join(", ") + "]";
	const dependencies = literal(JSON.stringify(ids));
	const module = modern ? queryModule : "Standard.Visualization.Widgets";
	const args = modern
		? [
				literal(method.module),
				literal(method.definedOnType),
				literal(descriptor.name),
				names,
				dependencies,
				descriptor.receiverType ? "False" : "True",
			]
		: ["." + descriptor.name, names, dependencies];
	if (modern && (search || revision || Object.keys(typeDefaults).length))
		args.push(
			literal(search),
			literal(JSON.stringify(typeDefaults)),
			literal(revision),
		);
	return {
		visualizationModule: module,
		expression: {
			module,
			definedOnType: module,
			name: modern ? "resolve_call" : "get_widget_json",
		},
		positionalArgumentsExpressions: args,
	};
}

/** Let edits and cancellations run between batches of parsed choices. */
function pauses(signal) {
	let checked = 0;
	return async () => {
		if (++checked % 250) return;
		await new Promise((resolve) => setImmediate(resolve));
		signal?.throwIfAborted();
	};
}
// Pickers and conditions usually repeat the same columns, so check each value once.
function choiceWriter(ast, bindings, signal) {
	const scopes = new Map();
	const pause = pauses(signal);
	return (kind, feeds) => {
		const scope = JSON.stringify([kind, feeds]);
		if (!scopes.has(scope)) scopes.set(scope, new Map());
		const known = scopes.get(scope);
		function check(raw) {
			try {
				const token = kind === "expression" ? checkedText(raw) : raw;
				const value = ast.parseExpression(token);
				if (value?.code() !== token) return;
				if (kind === "expression") {
					validateChoice(ast, value, bindings, feeds);
					return argumentCode(ast, value, token);
				}
				const literal = textArgument(ast, value);
				if (literal) return JSON.stringify(literal.text);
			} catch {
				// Leave out a choice that cannot be written back as this argument.
			}
		}
		return async (raw) => {
			if (!known.has(raw)) {
				await pause();
				known.set(raw, check(raw));
			}
			return known.get(raw);
		};
	};
}
async function validateOptions(editor, writer, kind, feeds) {
	const write = writer(kind, feeds);
	const kept = [];
	for (const choice of editor.choices) {
		const value = await write(choice.value);
		if (value === undefined) continue;
		if (kind === "expression")
			for (const { editor: nested } of choice.parameters)
				if (nested?.kind === "single")
					await validateOptions(nested, writer, "expression", []);
		kept.push({ ...choice, value });
	}
	editor.choices = kept;
}
export async function decodeCallWidgets(
	raw,
	descriptor,
	bindings = new Set(),
	signal,
) {
	const decoded = decodeArguments(
		raw,
		new Map(descriptor.arguments.map((a) => [a.label, a.type])),
	);
	let writer;
	const loadWriter = async () => {
		writer ??= choiceWriter((await loadTooling()).ast, bindings, signal);
	};
	for (const { arg: field } of decoded) {
		const arg = descriptor.arguments.find((a) => a.label === field.name);
		if (!arg) continue;
		if (
			arg.editor === "expression" &&
			field.editor?.kind === "list" &&
			field.editor.item?.kind === "single"
		) {
			await loadWriter();
			await validateOptions(field.editor.item, writer, "expression", []);
		}
		if (field.editor?.kind !== "single") continue;
		if (arg.widget === "integer" || arg.widget === "float") {
			field.editor.choices = field.editor.choices.flatMap((choice) => {
				const numeric = { ...arg, feeds: [] };
				const value = displayValue(numeric, choice.value);
				return numeric.widget === arg.widget ? [{ ...choice, value }] : [];
			});
			continue;
		}
		if (arg.editor !== "text" && arg.editor !== "expression") continue;
		await loadWriter();
		await validateOptions(field.editor, writer, arg.editor, arg.feeds);
	}
	// Writing a choice back can add to it, such as with parentheses.
	return chargeAll(decoded, { reply: replyLimit }, ({ arg }) => arg).map(
		({ arg }) => arg,
	);
}
