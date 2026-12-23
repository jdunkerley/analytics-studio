export { identifier } from "../../src/enso-append.ts";
export function insertAssignment(ast, block, name, expression) {
	const result = [...block.statements()].at(-1);
	if (result instanceof ast.ExpressionStatement)
		ast.visitRecursive(result.expression, (n) => {
			if (n instanceof ast.Ident && n.code() === name)
				throw Error("Name would shadow a reference in the result.");
		});
	const module = block.module;
	const index = block.lines.findLastIndex(
		(l) => l.statement?.node instanceof ast.Assignment,
	);
	// Enso stores a trailing comment as a newline token on its own block line.
	const position = block.lines[index + 1]?.newline.node.code().startsWith("#")
		? index + 2
		: index + 1;
	block.insert(
		position,
		ast.Assignment.new(name, expression, { edit: module }),
	);
}
