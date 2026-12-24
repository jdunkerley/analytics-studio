import { methodPointer } from "./discovery.mjs";
import { loadTooling } from "./graph.mjs";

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
function choices(values, depth, legacy, groups = []) {
	if (depth > 12) throw Error("Too many choice groups.");
	return values.flatMap((c) =>
		Array.isArray(c.value)
			? choices(c.value, depth + 1, legacy, [...groups, text(c.label)])
			: [
					{
						label: text(c.label ?? c.value),
						value: text(c.value),
						...(groups.length ? { groups } : {}),
						parameters: c.parameters
							.filter(namedPair)
							.map(([name, w]) =>
								argument(name, { widget: w }, depth + 1, legacy),
							),
					},
				],
	);
}
function editor(raw, depth, legacy) {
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
	switch (raw.constructor) {
		case "File_Browse":
			if (
				raw.action !== "Open" &&
				!(legacy && !Object.hasOwn(raw, "action") && raw.existing_only === true)
			)
				throw Error("Unsupported file action.");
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
				item: editor(raw.item_editor, depth + 1, legacy),
			};
		case "Single_Choice":
		case "Multiple_Choice":
			return {
				...props,
				kind: raw.constructor === "Single_Choice" ? "single" : "multiple",
				choices: choices(raw.values, depth, legacy),
			};
		default:
			throw Error("Unsupported widget.");
	}
}
function argument(name, result, depth, legacy) {
	const answer = { name: text(name), editor: null };
	try {
		if (result.resolver) {
			answer.dependencies = result.resolver.dependencies.map(text);
			answer.searchable = result.resolver.searchable === true;
		}
		const reason = result.error ?? result.unavailable;
		if (reason) answer.message = text(reason.message);
		else answer.editor = editor(result.widget, depth, legacy);
	} catch {
		answer.message = "This argument editor is unavailable.";
	}
	return answer;
}
export function decodeWidgets(raw, types = new Map()) {
	const legacy = Array.isArray(raw);
	const entries = legacy ? raw : raw?.arguments;
	if (!Array.isArray(entries)) throw Error("Invalid widget response.");
	return entries.filter(namedPair).map(([name, w]) => {
		const arg = argument(name, legacy ? { widget: w } : w, 0, legacy);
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
	if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(descriptor.name))
		throw Error("Unsupported method.");
	const { ast } = await loadTooling();
	const literal = (v) => ast.TextLiteral.new(text(v)).code();
	const names =
		"[" + descriptor.arguments.map((a) => literal(a.label)).join(", ") + "]";
	const dependencies = literal(JSON.stringify(ids));
	const module = modern ? queryModule : "Standard.Visualization.Widgets";
	const args = modern
		? [
				literal(descriptor[methodPointer].module),
				literal(descriptor[methodPointer].definedOnType),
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
