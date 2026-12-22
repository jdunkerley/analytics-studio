import { registerHooks } from "node:module";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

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
		return { ast, file, ids };
	});
}

async function parse(content) {
	const { ast, file, ids } = await loadTooling();
	const parts = file.splitFileContents(content);
	const { root, spans } = ast.parseModuleWithSpans(parts.code);
	const saved = ids.deserializeIdMap(parts.idMapJson ?? "[]");
	ast.setExternalIds(root.module, spans, saved);
	return { ast, file, ids, parts, root, spans, saved };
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

export async function projectGraph(
	content,
	{ graphId, revision, types = new Map() },
) {
	const { ast, root, saved } = await parse(content);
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
		let method = s.expression;
		while (method instanceof ast.App) method = method.function;
		const receiver =
			method instanceof ast.PropertyAccess ? method.lhs : s.expression;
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
		assignments.set(name, {
			id,
			name,
			expression: s.expression.code(),
			inputs,
			outputs: [{ id: "result", type: types.get(id)?.[0] ?? "Any" }],
		});
	}
	return {
		graphId,
		revision,
		capabilities: { source: true, execution: true, history: false },
		nodes: [...assignments.values()],
	};
}
