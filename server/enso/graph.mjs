import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { identifier, insertAssignment } from "./binding.mjs";

// Upstream compiles its workspace packages for bundlers. Supply missing
// relative extensions only during loading and only inside that workspace.
export async function withTooling(callback) {
	const root = process.env.ENSO_IDE_ROOT;
	if (!root) throw Error("Set ENSO_IDE_ROOT to a compiled Enso checkout.");
	const app = pathToFileURL(resolve(root, "app") + sep).href;
	const hook = registerHooks({
		resolve(spec, context, next) {
			if (
				spec.startsWith(".") &&
				context.parentURL?.startsWith(app) &&
				!spec.endsWith(".js") &&
				!spec.endsWith(".wasm")
			) {
				if (spec !== "." && spec !== "..")
					try {
						return next(`${spec}.js`, context);
					} catch (e) {
						if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
					}
				try {
					return next(spec, context);
				} catch (e) {
					if (e.code !== "ERR_UNSUPPORTED_DIR_IMPORT") throw e;
					return next(`${spec}/index.js`, context);
				}
			}
			return next(spec, context);
		},
	});
	try {
		return await callback(app);
	} finally {
		hook.deregister();
	}
}

export async function loadTooling() {
	return withTooling(async (app) => {
		const ast = await import(`${app}ydoc-shared/dist/ast/index.js`);
		const file = await import(`${app}ydoc-shared/dist/ensoFile.js`);
		const ids = await import(`${app}ydoc-server/dist/serialization.js`);
		const { spanMapToSpanGetter } = await import(
			`${app}ydoc-shared/dist/ast/idMap.js`
		);
		return { ast, file, ids, spanMapToSpanGetter };
	});
}

async function parse(content) {
	const { ast, file, ids, spanMapToSpanGetter } = await loadTooling();
	const parts = file.splitFileContents(content);
	const { root, spans } = ast.parseModuleWithSpans(parts.code);
	const saved = ids.deserializeIdMap(parts.idMapJson ?? "[]");
	ast.setExternalIds(root.module, spans, saved);
	return {
		ast,
		file,
		ids,
		parts,
		root,
		spans,
		saved,
		span: spanMapToSpanGetter(spans.nodes),
	};
}

// Only called for disposable fixture creation. Opening a user file must
// never generate replacement expression identities or rewrite metadata.
export async function trackSource(content) {
	const { ast, file, ids, parts, spans } = await parse(content);
	return file.combineFileParts({
		...parts,
		idMapJson: ids.serializeIdMap(ast.spanMapToIdMap(spans)),
		metadataJson: parts.metadataJson ?? '{"ide":{"node":{}}}',
	});
}

function receiverOf(ast, expression) {
	let method = expression;
	while (method instanceof ast.App) method = method.function;
	return method instanceof ast.PropertyAccess ? method.lhs : expression;
}

export async function projectGraph(
	content,
	{ graphId, revision, types = new Map() },
) {
	const { ast, root, saved, span } = await parse(content);
	const main = [...root.statements()].find(
		(s) => s instanceof ast.FunctionDef && s.name.code() === "main",
	);
	if (!(main?.body instanceof ast.BodyBlock))
		throw Error("Expected a main block.");
	const known = new Set(saved.entries().map(([, id]) => id));
	const assignments = new Map();
	for (const s of main.body.statements()) {
		if (!(s instanceof ast.Assignment)) continue;
		const name = s.pattern.code();
		const id = s.expression.externalId;
		if (!known.delete(id))
			throw Error("Missing or duplicate expression identity.");
		if (!(s.pattern instanceof ast.Ident) || assignments.has(name))
			throw Error("Unsupported binding in main.");
		const receiver = receiverOf(ast, s.expression);
		const upstream =
			receiver instanceof ast.Ident
				? assignments.get(receiver.code())
				: undefined;
		const inputs = upstream
			? [
					{
						id: "self",
						type: upstream.outputs[0].type,
						role: "primary",
						required: true,
						binding: {
							kind: "connection",
							source: { nodeId: upstream.id, portId: "result" },
						},
					},
				]
			: [];
		const expression = s.expression.code();
		const { from, to } = span(s.expression.id);
		const receiverTypes = [...(types.get(id) ?? [])];
		assignments.set(name, {
			id,
			name,
			expression,
			range: { from, to },
			bindingOffset: span(s.pattern.id).from,
			...(upstream &&
				receiver.id !== s.expression.id && {
					member: {
						argument: "self",
						call: expression
							.slice(receiver.code().length)
							.replace(/^\s*\.\s*/, ""),
					},
				}),
			inputs,
			receiverTypes,
			outputs: [{ id: "result", type: receiverTypes[0] ?? "Any" }],
		});
	}
	const result = [...main.body.statements()].at(-1);
	const imports = ["local.Studio.Main"];
	const importStatements = [];
	for (const statement of root.statements()) {
		if (!(statement instanceof ast.Import)) continue;
		importStatements.push(statement.code());
		const text = statement.code().trim().replace(/\s+/g, " ");
		if (text === "from Standard.Base import all") imports.push("Standard.Base");
		if (text === "from Standard.Table import all")
			imports.push("Standard.Table");
		if (
			[
				"from Standard.Table import all",
				"from Standard.Table import Table",
				"import Standard.Table.Table",
			].includes(text)
		)
			imports.push("Standard.Table.Table");
	}
	return {
		imports,
		importSource: importStatements.join("\n"),
		resultId:
			result instanceof ast.ExpressionStatement
				? result.expression.externalId
				: undefined,
		graphId,
		revision,
		capabilities: { source: true, execution: true, history: true },
		nodes: [...assignments.values()],
	};
}

function editableBlock({ ast, root }) {
	const definitions = [...root.statements()].filter(
		(s) => !(s instanceof ast.Import),
	);
	const [main] = definitions;
	if (
		definitions.length !== 1 ||
		!(main instanceof ast.FunctionDef) ||
		main.name.code() !== "main" ||
		main.argumentDefinitions.length ||
		!(main.body instanceof ast.BodyBlock)
	)
		throw Error("Expected a single main block.");
	const statements = [...main.body.statements()];
	if (
		!(statements.pop() instanceof ast.ExpressionStatement) ||
		!statements.length
	)
		throw Error("Expected bindings followed by a result.");
	const bindings = new Map();
	for (const s of statements) {
		if (!(s instanceof ast.Assignment) || !(s.pattern instanceof ast.Ident))
			throw Error("Unsupported binding in main.");
		const name = identifier(s.pattern.code());
		if (bindings.has(name)) throw Error("Name already exists.");
		bindings.set(name, s);
	}
	ast.visitRecursive(main.body, (n) => {
		if (
			n instanceof ast.Invalid ||
			n instanceof ast.Generic ||
			n instanceof ast.FunctionDef ||
			(n instanceof ast.BodyBlock && n.id !== main.body.id) ||
			(n instanceof ast.TextLiteral &&
				n.open?.code().length === 1 &&
				!n.close?.code()) ||
			(n instanceof ast.OprApp &&
				(!n.lhs ||
					!n.rhs ||
					!n.operator.ok ||
					n.operator.value.code() === "->"))
		)
			throw Error("Invalid or unsupported expression in main.");
	});
	// A card currently represents exactly one direct receiver or alias.
	// Reject dependencies that would otherwise disappear from the canvas.
	const available = new Set();
	for (const [name, s] of bindings) {
		const receiver = receiverOf(ast, s.expression);
		ast.visitRecursive(s.expression, (n) => {
			if (
				n instanceof ast.Ident &&
				bindings.has(n.code()) &&
				(n.id !== receiver?.id || !available.has(n.code()))
			)
				throw Error("Unsupported or ambiguous binding reference.");
		});
		available.add(name);
	}
	return { block: main.body, bindings };
}

function serialize({ ast, file, ids, parts, root }) {
	const { code, info } = ast.printWithSpans(root);
	return file.combineFileParts({
		...parts,
		code,
		idMapJson: ids.serializeIdMap(ast.spanMapToIdMap(info)),
	});
}

// Context events have no execution ID. Give the non-card result a fresh
// correlation ID even for history replay and changes to its inputs only.
export async function executionSource(content) {
	const state = await parse(content);
	const { block } = editableBlock(state);
	const result = [...block.statements()].at(-1);
	result.expression.setExternalId(randomUUID());
	return serialize(state);
}
function checkedText(value) {
	if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value))
		throw Error("Expected a single expression.");
	return value.trim();
}

function parseValue({ ast, root }, value) {
	const text = checkedText(value);
	const expression = ast.parseExpression(text, root.module);
	if (!expression || expression.code() !== text)
		throw Error("Invalid expression.");
	return expression;
}

// Reuse a removed binding's ID only when one added binding has the
// same expression and neither side has multiple candidates.
function uniqueChanges(before, after) {
	const changes = new Map();
	for (const [name, s] of before) {
		if (after.has(name)) continue;
		const code = s.expression.code();
		changes.set(code, changes.has(code) ? null : s);
	}
	return changes;
}

export async function editSource(content, command) {
	const state = await parse(content);
	const { ast, saved } = state;
	const { block, bindings } = editableBlock(state);
	const known = new Set(saved.entries().map(([, id]) => id));
	for (const s of bindings.values())
		if (!known.delete(s.expression.externalId))
			throw Error("Missing or duplicate expression identity.");
	if (command.kind === "setSource") {
		const { source } = command;
		if (typeof source !== "string" || source.includes("#### METADATA ####"))
			throw Error("Expected module text without metadata.");
		const next = ast.parseModuleWithSpans(source);
		const updated = editableBlock({ ...next, ast });
		const removed = uniqueChanges(bindings, updated.bindings);
		const added = uniqueChanges(updated.bindings, bindings);
		for (const [name, s] of updated.bindings) {
			const code = s.expression.code();
			const previous =
				bindings.get(name) ?? (added.get(code) === s && removed.get(code));
			if (previous) s.expression.setExternalId(previous.expression.externalId);
		}
		return serialize({ ...state, ...next });
	}
	if (command.kind === "create") {
		const name = identifier(command.name);
		if (bindings.has(name)) throw Error("Name already exists.");
		const { values } = command;
		if (!Array.isArray(values) || values.length !== 1)
			throw Error("Expected one Table.new argument.");
		const expression = parseValue(state, `Table.new ${checkedText(values[0])}`);
		if (
			!(expression instanceof ast.App) ||
			expression.function.code() !== "Table.new" ||
			expression.argumentName
		)
			throw Error("Expected one Table.new argument.");
		insertAssignment(ast, block, name, expression);
		editableBlock(state);
		return serialize(state);
	}
	const target = [...bindings.values()].find(
		(s) => s.expression.externalId === command.nodeId,
	);
	if (!target) throw Error("Unknown binding.");
	if (command.kind === "rename") {
		const name = identifier(command.name);
		const old = target.pattern.code();
		if (name === old) return content;
		if (bindings.has(name)) throw Error("Name already exists.");
		let bound = false;
		for (const s of block.statements()) {
			ast.visitRecursive(
				s instanceof ast.Assignment ? s.expression : s,
				(n) => {
					if (!(n instanceof ast.Ident)) return;
					if (n.code() === name || (n.code() === old && !bound))
						throw Error("Ambiguous reference.");
					if (n.code() === old) n.setToken(name);
				},
			);
			if (s.id === target.id) bound = true;
		}
		target.pattern.setToken(name);
	} else if (command.kind === "setExpression") {
		const replacement = parseValue(state, command.expression);
		replacement.setExternalId(target.expression.externalId);
		target.setExpression(replacement);
		editableBlock(state);
	} else throw Error("Unsupported command.");
	return serialize(state);
}
