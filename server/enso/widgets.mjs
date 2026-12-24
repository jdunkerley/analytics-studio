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
// An argument with more choices than this cannot fit in a reply.
const choiceLimit = 50_000;
/** Cards have no control for the others, so there is nothing to explain. */
function shownOnCards(raw) {
	switch (raw.constructor) {
		case "Single_Choice":
		case "Column_Name":
			return true;
		case "Order_By":
			return !raw.name_only;
		case "Vector_Editor":
			// A list becomes a condition when its choices take parameters.
			return (
				raw.item_editor?.constructor === "Single_Choice" &&
				Array.isArray(raw.item_editor.values) &&
				raw.item_editor.values.some((c) => c?.parameters?.length)
			);
	}
	return false;
}
/** Newer replies name columns once, so a small reply can expand without limit. */
function spend(context, count) {
	context.spent.choices += count;
	if (context.spent.choices > choiceLimit)
		throw Object.assign(Error(tooMany), { tooMany: true });
}
/** The columns of one table in a newer reply, or undefined if it sent none. */
function columnsFrom(raw, context) {
	const source = Object.hasOwn(context.columns, raw.from ?? "")
		? context.columns[raw.from ?? ""]
		: undefined;
	if (
		!Array.isArray(source?.names) ||
		!source.names.every((n) => typeof n === "string")
	)
		return;
	const kinds = Array.isArray(raw.kinds) ? raw.kinds : [];
	return {
		first: source.names[0],
		// Offer a column whose kind is unknown. Enso reports the mismatch.
		names: source.names.filter((_, i) => {
			const kind = source.kinds?.[i];
			return !kinds.length || !columnKinds.has(kind) || kinds.includes(kind);
		}),
	};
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
	spend(context, columns?.names.length ?? 0);
	const names = (value = quote) =>
		(columns?.names ?? []).map((name) => choice(name, value(name)));
	const list = (item, itemDefault) => ({ kind: "list", itemDefault, item });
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
			if (raw.expression && columns.first !== undefined)
				extra.push(
					choice(
						"<Expression>",
						"(expr " +
							quote("[" + columns.first.replaceAll("]", "]]") + "]") +
							")",
					),
				);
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
			return list(
				plain(),
				columns?.names.length ? quote(columns.names[0]) : "''",
			);
		case "Order_By": {
			if (!columns) return list(plain(), "''");
			const item = raw.name_only
				? names(reference)
				: [
						choice("Name", "..Name", [{ name: "name", editor: plain() }]),
						choice("Index", "..Index", [
							{ name: "index", editor: { kind: "number" } },
						]),
					];
			return list(
				{ kind: "single", choices: item },
				columns.first === undefined ? "''" : reference(columns.first),
			);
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
	return values.flatMap((c) => {
		try {
			return Array.isArray(c.value)
				? choices(c.value, depth + 1, context, [...groups, text(c.label)])
				: [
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
export function decodeWidgets(raw, types = new Map()) {
	const legacy = Array.isArray(raw);
	const entries = legacy ? raw : raw?.arguments;
	const context = { legacy, columns: (!legacy && raw?.columns) || {} };
	if (!Array.isArray(entries)) throw Error("Invalid widget response.");
	return entries.filter(namedPair).map(([name, w]) => {
		const arg = argument(name, legacy ? { widget: w } : w, 0, {
			...context,
			spent: { choices: 0 },
		});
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

// Keeps every choice of a 1,000-column table in a method with 17 column pickers.
const replyLimit = 2_000_000;
function bounded(fields) {
	const answer = [...fields];
	let size = 0;
	// Controls that cards cannot show yet take what is left.
	for (const shown of [true, false])
		for (const [i, field] of fields.entries()) {
			const { editor } = field;
			// A list needs parameters to become a condition on the card.
			const visible =
				editor?.kind === "single" ||
				(editor?.kind === "list" &&
					editor.item?.kind === "single" &&
					editor.item.choices.some((c) => c.parameters.length));
			if (visible !== shown) continue;
			const length = JSON.stringify(field).length;
			if (size + length <= replyLimit) size += length;
			else
				answer[i] = {
					...field,
					editor: null,
					...(shown && {
						message: tooMany,
						retryable: false,
					}),
				};
		}
	return answer;
}
// Pickers and conditions usually repeat the same columns, so check each value once.
function choiceWriter(ast, bindings) {
	const scopes = new Map();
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
		return (raw) => {
			if (!known.has(raw)) known.set(raw, check(raw));
			return known.get(raw);
		};
	};
}
function validateOptions(editor, writer, kind, feeds) {
	const write = writer(kind, feeds);
	editor.choices = editor.choices.flatMap((choice) => {
		const value = write(choice.value);
		if (value === undefined) return [];
		if (kind === "expression")
			for (const { editor: nested } of choice.parameters)
				if (nested?.kind === "single")
					validateOptions(nested, writer, "expression", []);
		return [{ ...choice, value }];
	});
}
export async function decodeCallWidgets(raw, descriptor, bindings = new Set()) {
	const fields = bounded(
		decodeWidgets(
			raw,
			new Map(descriptor.arguments.map((a) => [a.label, a.type])),
		),
	);
	let writer;
	const loadWriter = async () => {
		writer ??= choiceWriter((await loadTooling()).ast, bindings);
	};
	for (const field of fields) {
		const arg = descriptor.arguments.find((a) => a.label === field.name);
		if (!arg) continue;
		if (
			arg.editor === "expression" &&
			field.editor?.kind === "list" &&
			field.editor.item?.kind === "single"
		) {
			await loadWriter();
			validateOptions(field.editor.item, writer, "expression", []);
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
		validateOptions(field.editor, writer, arg.editor, arg.feeds);
	}
	return fields;
}
