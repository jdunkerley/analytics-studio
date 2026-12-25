// @vitest-environment node
import { parseSync } from "vite";
import { expect, it, vi } from "vitest";

// Features ask what a project can do, through `state.capabilities` and the optional members
// of `StudioSession`. They never ask which backend it has, or what else a session has on it.
// See "How to add a backend" in sdk/README.md.

const sdk = "@analytics-studio/sdk";
/** Everything that features may import, so that a new adapter or engine is refused without
 * being listed. An entry that ends in a slash allows what is below it. */
const imports = [
	"./",
	"@/components/",
	"@/features/",
	"@/import-table",
	"@/studio-providers",
	"@/ui/",
	sdk,
	"@base-ui/react/",
	"@codemirror/",
	"@tanstack/react-query",
	"react",
	"react-dom",
];
/** Exports of the SDK that belong to one kind of backend, or that present one. */
const engines = new Set([
	"DraftSession",
	"EvaluationAdapter",
	"EvaluationState",
	"ObservableEditor",
	"SourceConflict",
	"SourceDraftEditor",
	"StructuredGraph",
	"WorkflowSession",
	"createStudioSession",
	"readOnlySession",
	"sourceSession",
	"stepGraph",
	"structuredSession",
]);
/** Words that only one backend uses. The names of the projects are added to them. */
const backends = new Set(["bike", "enso", "structured", "duckdb"]);
/** What a step has says something about its card, and not about the session. */
const ofSteps = new Set(["member", "result"]);
const session = /^(session|core|engine|backend|adapter)$/i;
/** `in` may ask what the browser offers, by one of these names alone. Any other name can stand
 * for a session or a part of it, which the text does not show. `document` often does. */
const platform = new Set(["window", "navigator", "event", "nativeEvent"]);
/** Functions of `Object` and `Reflect` that tell what an object has or is. */
const questions = new Set([
	"entries",
	"getOwnPropertyDescriptor",
	"getOwnPropertyDescriptors",
	"getOwnPropertyNames",
	"getOwnPropertySymbols",
	"get",
	"getPrototypeOf",
	"has",
	"keys",
	"values",
]);

type Syntax = { type: string; start: number; end: number } & Record<
	string,
	unknown
>;
const isSyntax = (value: unknown): value is Syntax =>
	typeof value === "object" && value !== null && "type" in value;
const text = (value: unknown) => (typeof value === "string" ? value : "");
/** The name that a syntax node stands for: an identifier, the text of a string, or the last
 * part of a member such as `project.session`. */
function nameOf(value: unknown): string {
	if (!isSyntax(value)) return "";
	if (value.type === "MemberExpression") return nameOf(value.property);
	if (value.type === "ParenthesizedExpression") return nameOf(value.expression);
	return text(value.name) || text(value.value);
}
/** Whether a word of this text, or a part of a name such as `isBike`, belongs to a backend.
 * Two parts can make one word, as in `useDuckDB`. */
function namesBackend(words: string, projects: readonly string[]) {
	// A function of the platform.
	const known = words.replaceAll("structuredClone", "");
	const parts = (known.match(/[A-Za-z]+/g) ?? []).flatMap((word) => {
		const split = word.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];
		return [word, ...split, ...split.map((part, i) => part + split[i + 1])];
	});
	return (
		parts.some((part) => backends.has(part.toLowerCase())) ||
		projects.some((name) => ` ${known.trim()} `.includes(` ${name} `))
	);
}

/** Why a file depends on the shape or the backend of a session, as "line: reason". */
function offences(
	file: string,
	source: string,
	projects: readonly string[] = [],
) {
	const { program, errors } = parseSync(file, source);
	if (errors.length) throw Error(`Cannot parse ${file}.`);
	const found: string[] = [];
	function report(node: Syntax, reason: string) {
		const line = source.slice(0, node.start).split("\n").length;
		found.push(`${line}: ${reason}`);
	}
	function checkImport(node: Syntax, from: unknown) {
		if (!isSyntax(from) || from.type !== "Literal")
			return report(node, "imports a path that is not written out");
		const path = nameOf(from);
		if (
			// A path that climbs out of an allowed folder can lead anywhere.
			path.split("/").includes("..") ||
			!imports.some((allowed) =>
				allowed.endsWith("/") ? path.startsWith(allowed) : path === allowed,
			)
		)
			report(node, `imports ${path}`);
		// Its types describe any provider. Its values name them.
		const names = Array.isArray(node.specifiers) ? node.specifiers : [];
		const types =
			node.importKind === "type" ||
			(names.length > 0 && names.every((s) => s.importKind === "type"));
		if (path === "@/studio-providers" && !types)
			report(node, "imports the providers");
	}
	function check(node: Syntax) {
		switch (node.type) {
			case "BinaryExpression": {
				if (node.operator !== "in") break;
				const { left, right } = node;
				const browser =
					isSyntax(right) &&
					right.type === "Identifier" &&
					platform.has(nameOf(right));
				if (
					!browser &&
					!(ofSteps.has(nameOf(left)) && nameOf(right) === "step")
				)
					report(node, "tests for a property");
				break;
			}
			case "ForInStatement":
				if (session.test(nameOf(node.right)))
					report(node, "tests for a property");
				break;
			case "CallExpression": {
				// `Object.keys` of anything else is fine.
				const { callee } = node;
				const asks =
					isSyntax(callee) &&
					["Object", "Reflect"].includes(nameOf(callee.object)) &&
					questions.has(nameOf(callee.property));
				const [first] = Array.isArray(node.arguments) ? node.arguments : [];
				if (asks && session.test(nameOf(first)))
					report(node, "tests for a property");
				break;
			}
			case "MemberExpression": {
				const name = nameOf(node.property);
				if (["hasOwn", "hasOwnProperty", "ownKeys"].includes(name))
					report(node, "tests for a property");
				if (name === "constructor") report(node, "asks for a class");
				break;
			}
			case "ImportSpecifier":
			case "ExportSpecifier": {
				const name = nameOf(node.imported ?? node.local);
				if (engines.has(name)) report(node, `uses ${name}`);
				break;
			}
			case "TSImportType":
				checkImport({ ...node, importKind: "type" }, node.source);
				if (engines.has(nameOf(node.qualifier)))
					report(node, `uses ${nameOf(node.qualifier)}`);
				break;
			case "ImportDeclaration":
				checkImport(node, node.source);
				if (
					nameOf(node.source) === sdk &&
					Array.isArray(node.specifiers) &&
					node.specifiers.some((s) => s.type === "ImportNamespaceSpecifier")
				)
					report(node, "imports all of the SDK");
				break;
			case "ImportExpression":
			case "ExportAllDeclaration":
				checkImport(node, node.source);
				break;
			case "ExportNamedDeclaration":
				if (node.source) checkImport(node, node.source);
				break;
			case "Literal":
			case "Identifier":
			case "JSXIdentifier":
			case "JSXText":
			case "TemplateElement": {
				const { regex } = node as { regex?: { pattern?: unknown } };
				const words =
					node.type === "TemplateElement"
						? source.slice(node.start, node.end)
						: text(regex?.pattern) || nameOf(node);
				if (namesBackend(words, projects)) report(node, "names a backend");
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

/** The name of every project that the File menu can list. */
async function projectNames() {
	vi.stubEnv("STUDIO_LOCAL", "1");
	vi.stubEnv("STUDIO_BLANK", "1");
	try {
		const { studioProviders } = await import("@/studio-providers");
		const read = async () => ({ source: "", logs: [], steps: [] });
		return studioProviders({ readWorkflow: read }, read).map((p) => p.label);
	} finally {
		vi.unstubAllEnvs();
	}
}

it("never tests for the shape or the backend of a session in shared features", async () => {
	expect(files.length).toBeGreaterThan(20);
	const projects = await projectNames();
	expect(projects).toEqual(
		expect.arrayContaining(["Structured graph", "Blank Enso project"]),
	);
	expect(
		files.flatMap(([file, source]) =>
			offences(file, source, projects).map((offence) => `${file}:${offence}`),
		),
	).toEqual([]);
});
it.each([
	['const a = "editor" in session;', "tests for a property"],
	["const a = key in session;", "tests for a property"],
	["const a = 'readGraph' in session;", "tests for a property"],
	['const a = "result" in session;', "tests for a property"],
	["const a = Object.hasOwn(session, name);", "tests for a property"],
	["const a = session.hasOwnProperty(name);", "tests for a property"],
	["const a = Reflect.has(session, name);", "tests for a property"],
	["const a = Object.keys(session);", "tests for a property"],
	["const a = Object.entries(project.session);", "tests for a property"],
	["const a = Reflect.ownKeys(value);", "tests for a property"],
	["for (const key in session) use(key);", "tests for a property"],
	["const a = session.constructor.name;", "asks for a class"],
	['const a = session["constructor"];', "asks for a class"],
	[`import { WorkflowSession } from "${sdk}";`, "uses WorkflowSession"],
	[`import type { StructuredGraph as G } from "${sdk}";`, "uses Structured"],
	[`import type { EvaluationState } from "${sdk}";`, "uses EvaluationState"],
	[`import { stepGraph } from "${sdk}";`, "uses stepGraph"],
	[`export { sourceSession } from "${sdk}";`, "uses sourceSession"],
	[`type A = import("${sdk}").DraftSession;`, "uses DraftSession"],
	[`import * as sdk from "${sdk}";`, "imports all of the SDK"],
	[`import { bikeInput } from "${sdk}/example";`, "imports @analytics"],
	['import { Provider } from "@/projects";', "imports @/projects"],
	['const a = import("@/python-session");', "imports @/python-session"],
	['import type { A } from "@/python-files";', "imports @/python-files"],
	['export * from "@/python-files";', "imports @/python-files"],
	['type A = import("@/python-files").A;', "imports @/python-files"],
	['import { Engine } from "some-engine";', "imports some-engine"],
	['import { A } from "./../../python-session";', "imports ./../../python"],
	['import { A } from "@/ui/../python-session";', "imports @/ui/../python"],
	['import { A } from "@/features/../python-session";', "imports @/features/"],
	['import { type A, b } from "@/studio-providers";', "the providers"],
	["const a = import(path);", "imports a path that is not written out"],
	['import { studioProviders } from "@/studio-providers";', "the providers"],
	['const a = label === "Structured graph";', "names a backend"],
	["const a = `On Enso`;", "names a backend"],
	["const a = provider.isBike;", "names a backend"],
	["const a = env.ENSO_BIN;", "names a backend"],
	["const a = provider.isDuckDB;", "names a backend"],
	["const a = useDuckDBWorker();", "names a backend"],
	["const a = Object.getPrototypeOf(session);", "tests for a property"],
	['const a = "editor" in props;', "tests for a property"],
	['const a = "steps" in document;', "tests for a property"],
	['const a = "steps" in state.document;', "tests for a property"],
	['const a = "editor" in project.window;', "tests for a property"],
	["const a = Object.getOwnPropertySymbols(session);", "tests for a property"],
	["const a = <p>Starting DuckDB</p>;", "names a backend"],
	["const a = /enso/i.test(provider.label);", "names a backend"],
])("notices %s", (line, reason) => {
	const found = offences("shared.tsx", `// A comment.\n${line}`);
	expect(found.join()).toContain(reason);
	expect(found[0]).toMatch(/^2: /);
});
it("knows a new project by its name in the File menu", () => {
	const line = 'const a = label === "Numbers";';
	expect(offences("shared.tsx", line)).toEqual([]);
	expect(offences("shared.tsx", line, ["Numbers"])).toEqual([
		"1: names a backend",
	]);
});
it.each([
	"for (const key in values) use(key);",
	"// Enso needs a pause here.",
	"const a = session.files?.create;",
	'import type { StudioProvider } from "@/studio-providers";',
	'import { Undo } from "@/ui/icons";',
	`const a = !("result" in step);`,
	"const a = 'member' in (step);",
	"const a = structuredClone(value);",
	"const sensor = 1;",
	'const a = "unstructured";',
	"const a = Object.keys(values);",
	"const a = Object.assign(session, { name });",
	'const a = "touches" in event;',
	'const a = "ResizeObserver" in window;',
	'import { type StudioProvider } from "@/studio-providers";',
	"const a = duckDuckGo;",
	"const a = Object.values(edits).some(Boolean);",
	"class A { constructor() {} }",
])("accepts %s", (line) => {
	expect(offences("shared.tsx", line)).toEqual([]);
});
