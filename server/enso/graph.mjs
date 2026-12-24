import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { identifier, insertAssignment } from "./binding.mjs";
import { literalCode } from "./literals.mjs";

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

export function textArgument(ast, value) {
	if (
		value instanceof ast.TextLiteral &&
		(!value.isInterpolated() ||
			ast.TextLiteral.new(value.rawTextContent).code() === value.code())
	)
		return { text: value.rawTextContent };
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

export function argumentPort(label, index) {
	return label ?? "#" + (index + 1);
}
function callParts(ast, expression) {
	const args = [];
	let method = expression;
	while (method instanceof ast.App) {
		args.unshift({ name: method.argumentName?.code(), value: method.argument });
		method = method.function;
	}
	const receiver =
		method instanceof ast.PropertyAccess ? method.lhs : expression;
	return { receiver, method, args };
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
		const { receiver, method, args } = callParts(ast, s.expression);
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
		for (const [index, { name: label, value }] of args.entries()) {
			const feed = value instanceof ast.Ident && assignments.get(value.code());
			if (!feed) continue;
			const port = argumentPort(label, index);
			if (inputs.some((i) => i.id === port)) throw Error("Duplicate input.");
			inputs.push({
				id: port,
				role: "secondary",
				type: feed.outputs[0].type,
				required: true,
				offset: span(value.id).from - from,
				binding: {
					kind: "connection",
					source: { nodeId: feed.id, portId: "result" },
				},
			});
		}
		const receiverTypes = [...(types.get(id) ?? [])];
		assignments.set(name, {
			id,
			name,
			expression,
			range: { from, to },
			...(method instanceof ast.PropertyAccess && {
				call: {
					callee: method.code(),
					args: args.map(({ name, value }) => ({
						name,
						code: value.code(),
						...textArgument(ast, value),
					})),
				},
			}),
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
	const importBindings = [];
	for (const statement of root.statements()) {
		if (!(statement instanceof ast.Import)) continue;
		importStatements.push(statement.code());
		const from = statement.from?.code().replace(/\s/g, "");
		if (statement.all) {
			const hidden = statement.hiding
				?.code()
				.split(",")
				.map((n) => n.trim());
			importBindings.push({ from, hidden: hidden ?? [] });
			if (!from || hidden) continue;
			imports.push(from);
			if (from === "Standard.Table") imports.push("Standard.Table.Table");
		} else {
			for (const name of statement.import_
				?.code()
				.replace(/\s/g, "")
				.split(",") ?? []) {
				const path = from ? from + "." + name : name;
				importBindings.push({
					name: statement.as?.code() ?? name.split(".").at(-1),
					path,
				});
				if (!statement.as) imports.push(path);
			}
		}
	}
	return {
		imports,
		importBindings,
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

function validateSyntax(ast, expression, bodyId) {
	ast.visitRecursive(expression, (n) => {
		if (
			n instanceof ast.Invalid ||
			n instanceof ast.Generic ||
			n instanceof ast.FunctionDef ||
			(n instanceof ast.BodyBlock && n.id !== bodyId) ||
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
}
function validateReferences(ast, expression, bindings, direct, available) {
	ast.visitRecursive(expression, (n) => {
		if (
			n instanceof ast.Ident &&
			bindings.has(n.code()) &&
			(!direct.has(n.id) || !available.has(n.code()))
		)
			throw Error("Unsupported or ambiguous binding reference.");
	});
}
export function validateChoice(ast, expression, bindings, feeds) {
	validateSyntax(ast, expression);
	// Only the argument itself can become a wire. Nested references have no port.
	validateReferences(
		ast,
		expression,
		bindings,
		new Set([expression.id]),
		new Set(feeds),
	);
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
	const result = statements.pop();
	if (
		!(result instanceof ast.ExpressionStatement) ||
		(!statements.length && result.expression.code() !== "Nothing")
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
	validateSyntax(ast, main.body, main.body.id);
	// Only direct receivers, aliases and direct arguments have graph ports.
	// Reject dependencies that would otherwise disappear from the canvas.
	const available = new Set();
	for (const [name, s] of bindings) {
		const { receiver, args } = callParts(ast, s.expression);
		const direct = new Set([receiver?.id, ...args.map((a) => a.value.id)]);
		validateReferences(ast, s.expression, bindings, direct, available);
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
export function checkedText(value) {
	if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value))
		throw Error("Expected a single expression.");
	return value.trim();
}

function parseValue({ ast, root }, value) {
	return parseExact({ ast, root }, checkedText(value));
}
function parseExact({ ast, root }, text) {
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

export function argumentCode(ast, parsed, literal) {
	if (parsed instanceof ast.App && parsed.function instanceof ast.Vector)
		throw Error("A vector cannot be called as a function.");

	const atomic =
		parsed instanceof ast.Ident ||
		parsed instanceof ast.AutoscopedIdentifier ||
		parsed instanceof ast.TextLiteral ||
		parsed instanceof ast.NumericLiteral ||
		parsed instanceof ast.Vector ||
		parsed instanceof ast.Group ||
		parsed instanceof ast.PropertyAccess;
	return atomic ? literal : "(" + literal + ")";
}
function buildCall(state, command, plan) {
	const { ast } = state;
	const fields = [];
	let trailing;
	let named = false;
	for (const [i, arg] of plan.descriptor.arguments.entries()) {
		const value = command.values[i] ?? "";
		if (value === "") {
			named = true;
			continue;
		}
		const retained =
			command.kind === "configure" && value === plan.descriptor.defaults?.[i];
		const literal =
			arg.editor === "text" && !arg.feeds?.includes(value)
				? ast.TextLiteral.new(JSON.parse(value)).code()
				: literalCode(arg, retained ? value : checkedText(value));
		const parsed = parseExact(state, literal);
		const code = argumentCode(ast, parsed, literal);
		// A block string consumes the rest of the line. Move later options
		// before it and name the affected arguments to preserve their bindings.
		if (/[\r\n]/.test(code)) {
			if (trailing) throw Error("Edit multiple multiline arguments in Code.");
			trailing = { name: identifier(arg.label), code };
			named = true;
			continue;
		}
		named ||= arg.editor === "feed";
		fields.push({ name: named ? identifier(arg.label) : undefined, code });
	}
	if (trailing) fields.push(trailing);
	const text = [
		plan.callee,
		...fields.map((f) => (f.name ? f.name + "=" + f.code : f.code)),
	].join(" ");
	const expr = parseExact(state, text);
	const { args, method } = callParts(ast, expr);
	if (
		method.code() !== plan.callee ||
		args.length !== fields.length ||
		args.some(
			(a, i) => a.name !== fields[i].name || a.value.code() !== fields[i].code,
		)
	)
		throw Error("Expected one expression per argument.");
	return expr;
}
export async function editSource(content, command, plan) {
	const state = await parse(content);
	const { ast, saved } = state;
	const { block, bindings } = editableBlock(state);
	const known = new Set(saved.entries().map(([, id]) => id));
	for (const s of bindings.values())
		if (!known.delete(s.expression.externalId))
			throw Error("Missing or duplicate expression identity.");
	if (command.kind === "setInput" || command.kind === "swapInputs") {
		for (const { target, before, after } of plan.replacements) {
			const step = [...bindings.values()].find(
				(s) => s.expression.externalId === target.nodeId,
			);
			if (!step) throw Error("Unknown binding.");
			const { receiver, args } = callParts(ast, step.expression);
			const token =
				target.portId === "self"
					? receiver
					: args.find(({ name }, i) => argumentPort(name, i) === target.portId)
							?.value;
			if (
				!(token instanceof ast.Ident) ||
				token.code() !== before ||
				!bindings.has(after)
			)
				throw Error("Connection changed. Try again.");
			token.setToken(after);
		}
		editableBlock(state);
		return serialize(state);
	}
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
		const expression = buildCall(state, command, plan);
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
	} else if (command.kind === "setExpression" || command.kind === "configure") {
		const replacement =
			command.kind === "configure"
				? buildCall(state, command, plan)
				: parseValue(state, command.expression);
		replacement.setExternalId(target.expression.externalId);
		target.setExpression(replacement);
		editableBlock(state);
	} else throw Error("Unsupported command.");
	return serialize(state);
}
