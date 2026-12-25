// @vitest-environment node
import { parseSync } from "vite";
import { expect, it } from "vitest";

// Features ask what a project can do, through `state.capabilities` and the optional members
// of `StudioSession`. They never ask which backend it has, or what else a session has on it.
// See "How to add a backend" in sdk/README.md.

/** Exports of the SDK that belong to one kind of backend. */
const engines = new Set([
	"DraftSession",
	"EvaluationAdapter",
	"StructuredGraph",
	"WorkflowSession",
	"readOnlySession",
	"sourceSession",
	"structuredSession",
]);
const sdk = "@analytics-studio/sdk";
/** Files of the app that belong to a backend, such as `@/bike-files`. */
const adapters = /^@\/(bike|enso|structured|projects)/;
const backend = /bike|enso|structured|duckdb/i;
/** What a step has says something about its card, and not about the session. */
const allowed = new Set(['"member" in step', '"result" in step']);

type Syntax = { type: string; start: number; end: number } & Record<
	string,
	unknown
>;
const isSyntax = (value: unknown): value is Syntax =>
	typeof value === "object" && value !== null && "type" in value;
const text = (value: unknown) => (typeof value === "string" ? value : "");
/** The name that a syntax node stands for: an identifier, or the text of a string. */
const nameOf = (value: unknown) =>
	isSyntax(value) ? text(value.name) || text(value.value) : "";

/** Why a file depends on the shape or the backend of a session, as "line: reason". */
function offences(file: string, source: string) {
	const { program, errors } = parseSync(file, source);
	if (errors.length) throw Error(`Cannot parse ${file}.`);
	const found: string[] = [];
	function report(node: Syntax, reason: string) {
		const line = source.slice(0, node.start).split("\n").length;
		found.push(`${line}: ${reason}`);
	}
	function check(node: Syntax) {
		switch (node.type) {
			case "BinaryExpression":
				if (
					node.operator === "in" &&
					!allowed.has(source.slice(node.start, node.end))
				)
					report(node, "tests for a property");
				break;
			case "MemberExpression": {
				const name = nameOf(node.property);
				if (
					name === "hasOwn" ||
					name === "hasOwnProperty" ||
					(name === "has" && nameOf(node.object) === "Reflect")
				)
					report(node, "tests for a property");
				break;
			}
			case "ImportSpecifier":
			case "ExportSpecifier": {
				const name = nameOf(node.imported ?? node.local);
				if (engines.has(name)) report(node, "uses " + name);
				break;
			}
			case "TSImportType":
				if (engines.has(nameOf(node.qualifier)))
					report(node, "uses " + nameOf(node.qualifier));
				break;
			case "ImportDeclaration":
				// Its types describe any provider. Its values name them.
				if (
					nameOf(node.source) === "@/studio-providers" &&
					node.importKind !== "type"
				)
					report(node, "imports the providers");
				if (
					nameOf(node.source) === sdk &&
					Array.isArray(node.specifiers) &&
					node.specifiers.some((s) => s.type === "ImportNamespaceSpecifier")
				)
					report(node, "imports all of the SDK");
				break;
			case "Literal":
			case "Identifier":
			case "JSXIdentifier":
			case "JSXText":
			case "TemplateElement": {
				const words =
					node.type === "TemplateElement"
						? source.slice(node.start, node.end)
						: nameOf(node);
				if (adapters.test(words)) report(node, "imports " + words);
				else if (backend.test(words)) report(node, "names a backend");
				break;
			}
		}
	}
	(function visit(value: unknown) {
		if (Array.isArray(value)) return value.forEach(visit);
		if (typeof value !== "object" || value === null) return;
		if (isSyntax(value)) check(value);
		Object.values(value).forEach(visit);
	})(program);
	return found;
}

const files = Object.entries(
	import.meta.glob<string>("./**/*.{ts,tsx}", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
).filter(([file]) => !/\.test\.tsx?$/.test(file));

it("never tests for the shape or the backend of a session in shared features", () => {
	expect(files.length).toBeGreaterThan(20);
	expect(
		files.flatMap(([file, source]) =>
			offences(file, source).map((offence) => `${file}:${offence}`),
		),
	).toEqual([]);
});
it.each([
	['const a = "editor" in session;', "tests for a property"],
	["const a = key in session;", "tests for a property"],
	["const a = 'readGraph' in session;", "tests for a property"],
	["const a = Object.hasOwn(session, name);", "tests for a property"],
	["const a = session.hasOwnProperty(name);", "tests for a property"],
	["const a = Reflect.has(session, name);", "tests for a property"],
	[`import { WorkflowSession } from "${sdk}";`, "uses WorkflowSession"],
	[`import type { StructuredGraph as G } from "${sdk}";`, "uses Structured"],
	[`export { sourceSession } from "${sdk}";`, "uses sourceSession"],
	[`type A = import("${sdk}").DraftSession;`, "uses DraftSession"],
	[`import * as sdk from "${sdk}";`, "imports all of the SDK"],
	['import { Provider } from "@/projects";', "imports @/projects"],
	['const a = import("@/enso-session");', "imports @/enso-session"],
	['import { studioProviders } from "@/studio-providers";', "the providers"],
	['const a = label === "Structured graph";', "names a backend"],
	["const a = `On Enso`;", "names a backend"],
	["const a = provider.isBike;", "names a backend"],
	["const a = <p>Starting DuckDB</p>;", "names a backend"],
])("notices %s", (line, reason) => {
	const [first] = offences("shared.tsx", "// A comment.\n" + line);
	expect(first).toContain(reason);
	expect(first).toMatch(/^2: /);
});
it.each([
	"for (const key in values) use(key);",
	"// Enso needs a pause here.",
	"const a = session.files?.create;",
	'import type { StudioProvider } from "@/studio-providers";',
	'const a = !("result" in step);',
])("accepts %s", (line) => {
	expect(offences("shared.tsx", line)).toEqual([]);
});
