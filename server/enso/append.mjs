import { loadTooling } from "./graph.mjs";

export function identifier(name) {
	if (
		typeof name !== "string" ||
		!/^[a-z][a-zA-Z0-9_]*$/.test(name) ||
		[
			"type",
			"import",
			"export",
			"from",
			"as",
			"all",
			"hiding",
			"case",
			"of",
			"private",
			"foreign",
			"in",
		].includes(name)
	)
		throw Error("Invalid identifier.");
	return name;
}

export function argumentsFor(parameters, values) {
	if (!Array.isArray(values) || values.length > parameters.length)
		throw Error("Unexpected method arguments.");
	const args = [];
	for (const [i, param] of parameters.entries()) {
		const value = values[i];
		if (i >= values.length || value === "") {
			if (!param.optional) throw Error("A required value is missing.");
			continue;
		}
		if (args.length !== i)
			throw Error("Only trailing defaults may be omitted.");
		if (
			typeof value === "string" &&
			/^-?(0|[1-9][0-9]*)$/.test(value) &&
			Number.isSafeInteger(Number(value))
		)
			args.push(Number(value));
		else if (Number.isSafeInteger(value)) args.push(value);
		else throw Error("Expected a safe integer.");
	}
	return args;
}

// Accept only a descriptor selected by the server for the current receiver.
export async function appendMethod(
	content,
	{ producerId, descriptor, name, values = [] },
) {
	identifier(name);
	identifier(descriptor.name);
	const args = argumentsFor(descriptor.arguments, values);
	const { ast, file, ids } = await loadTooling();
	const parts = file.splitFileContents(content);
	const { root, spans } = ast.parseModuleWithSpans(parts.code);
	const saved = ids.deserializeIdMap(parts.idMapJson ?? "[]");
	ast.setExternalIds(root.module, spans, saved);
	const block = [...root.statements()].find(
		(s) => s instanceof ast.FunctionDef && s.name.code() === "main",
	)?.body;
	if (!(block instanceof ast.BodyBlock)) throw Error("Expected a main block.");
	const index = block.lines.findLastIndex(
		(l) => l.statement?.node instanceof ast.Assignment,
	);
	const producer = [...block.statements()].find(
		(s) =>
			s instanceof ast.Assignment && s.expression.externalId === producerId,
	);
	if (!(producer?.pattern instanceof ast.Ident))
		throw Error("Unknown receiver.");
	if (
		[...block.statements()].some(
			(s) => s instanceof ast.Assignment && s.pattern.code() === name,
		)
	)
		throw Error("Name already exists.");
	const module = root.module;
	let expression = ast.PropertyAccess.new(
		module,
		ast.Ident.new(module, identifier(producer.pattern.code())),
		descriptor.name,
	);
	for (const value of args) {
		const arg =
			value < 0
				? ast.parseExpression(`(${value})`, module)
				: ast.NumericLiteral.tryParse(String(value), module);
		if (!arg) throw Error("Expected an integer.");
		expression = ast.App.positional(expression, arg, module);
	}
	// Enso stores a trailing comment as a newline token on its own block line.
	const position = block.lines[index + 1]?.newline.node.code().startsWith("#")
		? index + 2
		: index + 1;
	block.insert(
		position,
		ast.Assignment.new(name, expression, { edit: module }),
	);
	const { code, info } = ast.printWithSpans(root);
	return file.combineFileParts({
		...parts,
		code,
		idMapJson: ids.serializeIdMap(ast.spanMapToIdMap(info)),
	});
}
