import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import {
	type ArgumentControl,
	type ComponentDescriptor,
	type GraphEdit,
	type GraphNode,
	type GraphSnapshot,
	type Preview,
	type Step,
	tablePreview,
	type WorkflowSnapshot,
} from "@analytics-studio/sdk";
// Routing, request limits, ownership, what is saved for a project, planning, discovery and argument literals are
// the server's own code, and so is the module that Enso tables opens with.
// Evaluation is simulated, because it needs an Enso engine. The rest of openProject
// is copied by hand from server/enso/project.mjs and can drift: the busy flag, history
// stacks, reply shapes, history conflicts, status refresh and the loop that attaches
// arguments and compatible sources to cards. The shape of a call is copied from
// server/enso/graph.mjs, which needs the Enso parser.
// Live argument choices also go through the server's own code. Only the engine's answer
// is simulated: none, unless a test offers some. A test that refreshes the suggestions
// gets a new control version and the same suggestions.
// It does not simulate a rollback that fails (HTTP 503) or stored files. Its logs are always empty, as the server's are, so
// log assertions prove nothing here.
// @ts-expect-error The server is plain JavaScript.
import { discover, plan } from "../../server/enso/commands.mjs";
// @ts-expect-error The server is plain JavaScript.
import { controlQueries } from "../../server/enso/controls.mjs";
// @ts-expect-error The server is plain JavaScript.
import { callChoices, wireSources } from "../../server/enso/discovery.mjs";
// @ts-expect-error The server is plain JavaScript.
import { tripsSource as fixtureSource } from "../../server/enso/fixture.mjs";
// @ts-expect-error The server is plain JavaScript.
import { literalCode } from "../../server/enso/literals.mjs";
// @ts-expect-error The server is plain JavaScript.
import { temporaryProjects } from "../../server/enso/project.mjs";
// @ts-expect-error The server is plain JavaScript.
import { projectRoutes } from "../../server/enso/transport.mjs";

type Command =
	| GraphEdit["commands"][number]
	| { readonly kind: "setSource"; readonly source: string };
/** What the server's planner returns for the command it accepted. */
interface Plan {
	readonly callee?: string;
	readonly descriptor?: ComponentDescriptor;
	readonly replacements?: readonly {
		readonly target: { readonly nodeId: string; readonly portId: string };
		readonly before: string;
		readonly after: string;
	}[];
}
interface Binding {
	readonly id: string;
	readonly name: string;
	readonly expression: string;
	/** Where the expression starts in the source. */
	readonly from: number;
}
const opened = "trips = table\nrides = table\ncount = trips.row_count";
/** The module that the server writes for Enso tables. */
export const tripsSource: string = fixtureSource;
const reverted = () =>
	Object.assign(Error("Evaluation failed."), { code: "ENSO_EDIT_REVERTED" });

const base = "Standard.Base.Data.";
const tableType = "Standard.Table.Table.Table";
const integerType = base + "Numbers.Integer";
const range =
	base +
	"Index_Sub_Range.Index_Sub_Range | " +
	base +
	"Range.Range | " +
	integerType;
const textType = base + "Text.Text";
/** A few suggestions in the form that the engine sends, taken from Standard.Table and
 * Standard.Base 2026.1.1-dev. Evaluation only knows some of them. The signatures are
 * copied by hand and leave out options that the real methods have. They can drift from
 * the libraries without a test failing. */
const method = (
	name: string,
	returnType: string,
	args: readonly object[],
	header: readonly string[],
	more: object = {},
) => ({
	type: "method",
	module: "Standard.Table.Table",
	selfType: tableType,
	isStatic: false,
	name,
	returnType,
	documentation: ["---", ...header, "---", ""].join("\n"),
	arguments: [
		{ name: "self", reprType: tableType, hasDefault: false },
		...args,
	],
	...more,
});
const required = (name: string) => ({
	hasDefault: true,
	defaultValue: `Missing_Argument.throw "${name}"`,
});
const rows = {
	name: "range",
	reprType: range,
	hasDefault: true,
	defaultValue: "..First",
};
const problems = {
	name: "on_problems",
	reprType: "Standard.Base.Errors.Problem_Behavior.Problem_Behavior",
	hasDefault: true,
	defaultValue: "..Report_Warning",
};
const suggestions = {
	currentVersion: 1,
	// The picker opens on Suggested as soon as one component has a rank.
	groups: ["Selections", "Metadata", "Calculations", "Values", "Input"].map(
		(name) => ({ library: "Standard.Base", name }),
	),
	entries: [
		method("take", tableType, [rows], ["group: Standard.Base.Selections"]),
		method("drop", tableType, [rows], ["group: Standard.Base.Selections"]),
		method(
			"row_count",
			integerType,
			[],
			["aliases: [count]", "group: Standard.Base.Metadata"],
		),
		method(
			"zip",
			tableType,
			[
				{ name: "right", reprType: tableType, ...required("right") },
				{
					name: "keep_unmatched",
					reprType:
						base +
						"Boolean.Boolean | Standard.Base.Errors.Problem_Behavior.Report_Unmatched",
					hasDefault: true,
					defaultValue: "Report_Unmatched",
				},
				{
					name: "right_prefix",
					reprType: textType,
					hasDefault: true,
					defaultValue: "'Right '",
				},
				problems,
			],
			["aliases: [join by row position]", "group: Standard.Base.Calculations"],
		),
		method(
			"set",
			tableType,
			[{ name: "value", reprType: textType, ...required("value") }, problems],
			["group: Standard.Base.Values", "suggested: 3"],
		),
		method(
			"new",
			tableType,
			[
				{
					name: "columns",
					reprType: base + "Vector.Vector",
					hasDefault: false,
				},
			],
			["icon: table_edit"],
			{ isStatic: true },
		),
		method(
			"read",
			"Any",
			[{ name: "path", reprType: textType, ...required("path") }],
			["group: Standard.Base.Input", "suggested: 1"],
			{
				module: "Standard.Base.Data",
				selfType: "Standard.Base.Data",
				isStatic: true,
				reexport: "Standard.Base",
			},
		),
	].map((suggestion, id) => ({ id, suggestion })),
};

/** One binding per line, such as `count = trips.row_count`, alone or in a main block
 * that ends with a result. IDs follow names. */
function parse(
	source: string,
	known: readonly Pick<Binding, "id" | "name">[],
	next: () => string,
) {
	const bindings: Binding[] = [];
	const lines = source.split("\n");
	const module = lines.some((l) => /^(main =|from |import )/.test(l));
	const result = module
		? lines.map((l) => /^ +[^\s#]/.test(l)).lastIndexOf(true)
		: -1;
	if (module && (!lines.includes("main =") || result < 0))
		throw Error("Expected a single main block.");
	let start = 0;
	for (const [index, line] of lines.entries()) {
		const at = start;
		start += line.length + 1;
		if (!line.trim() || line.trim().startsWith("#") || index === result)
			continue;
		if (module && /^(main =$|from |import )/.test(line)) continue;
		const [, before = "", name, expression] =
			/^( *(\w+) = )(.+)$/.exec(line) ?? [];
		if (!name || !expression || bindings.some((b) => b.name === name))
			throw reverted();
		const id = known.find((b) => b.name === name)?.id ?? next();
		bindings.push({ id, name, expression, from: at + before.length });
	}
	return bindings;
}
/** Split a call at the spaces that are not inside brackets or text. */
function words(expression: string) {
	const found = [""];
	let depth = 0;
	for (const [token] of expression.matchAll(/"(?:\\.|[^"\\])*"|./g)) {
		if (token === "[" || token === "(") depth++;
		if (token === "]" || token === ")") depth--;
		if (token === " " && !depth) found.push("");
		else found[found.length - 1] += token;
	}
	return found;
}
function analyse(expression: string, earlier: readonly Binding[]) {
	const [callee = "", ...rest] = words(expression);
	const [, receiver, name] = /^(\w+)\.(\w+)$/.exec(callee) ?? [];
	let offset = callee.length;
	const args = rest.map((word) => {
		const [, label, code = word] = /^([a-z]\w*)=(.+)$/.exec(word) ?? [];
		offset += 1 + word.length;
		return {
			name: label,
			code,
			offset: offset - code.length,
			...(code.startsWith('"') && { text: JSON.parse(code) as string }),
		};
	});
	return {
		callee,
		method: name,
		receiver: earlier.find((b) => b.name === receiver),
		args,
	};
}
type Column = readonly [string, readonly (string | number | null)[]];
/** A whole result. A preview keeps only the first hundred rows of a table. */
type Value =
	| Extract<Preview, { kind: "scalar" }>
	| { readonly kind: "table"; readonly columns: readonly Column[] };
const scalar = (value: string | number): Value => ({ kind: "scalar", value });
const table = (columns: readonly Column[]): Value => ({
	kind: "table",
	columns,
});
const rowCount = (columns: readonly Column[]) =>
	Math.max(0, ...columns.map(([, cells]) => cells.length));
function preview(value: Value): Preview {
	if (value.kind === "scalar") return value;
	const { columns } = value;
	const length = rowCount(columns);
	return tablePreview(
		columns.map(([label], i) => ({ id: "c" + i, label })),
		Array.from({ length }, (_, row) => ({
			id: "r" + row,
			cells: columns.map(([, cells]) => cells[row] ?? null),
		})),
	);
}
/** Run a handful of calls. Everything else is refused in the way that the server
 * refuses what Enso cannot evaluate, even where Enso could. */
function evaluateStep(
	{ expression }: Binding,
	earlier: readonly Binding[],
	values: ReadonlyMap<string, Value>,
): Value {
	if (expression === "table") return table([["Trips", [384, 212]]]);
	if (/^-?\d+$/.test(expression)) return scalar(Number(expression));
	const { callee, method, receiver, args } = analyse(expression, earlier);
	const argument = (name: string, position: number) =>
		(
			args.find((a) => a.name === name) ??
			(args[position]?.name === undefined ? args[position] : undefined)
		)?.code;
	if (callee === "Table.new")
		try {
			return table(JSON.parse(argument("columns", 0) ?? ""));
		} catch {
			throw reverted();
		}
	const self = receiver && values.get(receiver.id);
	if (self?.kind !== "table") throw reverted();
	const count = argument("range", 0) ?? "1";
	switch (method) {
		case "row_count":
			return scalar(rowCount(self.columns));
		case "take":
		case "drop":
			if (!/^\d+$/.test(count)) throw reverted();
			return table(
				self.columns.map(([label, cells]) => [
					label,
					method === "take" ? cells.slice(0, +count) : cells.slice(+count),
				]),
			);
		case "zip": {
			const from = earlier.find((b) => b.name === argument("right", 0));
			const right = from && values.get(from.id);
			if (right?.kind !== "table") throw reverted();
			const prefix = JSON.parse(argument("right_prefix", 1) ?? '"Right "');
			const left = self.columns;
			return table([
				...left,
				...right.columns.map(
					([label, cells]): Column => [
						left.some(([l]) => l === label) ? prefix + label : label,
						cells,
					],
				),
			]);
		}
	}
	throw reverted();
}

/** Replace one name wherever it is used as a reference. */
const rename = (text: string, from: string, to: string) =>
	text.replace(RegExp('"[^"]*"|\\b' + from + "\\b", "g"), (found) =>
		found === from ? to : found,
	);
function callText(
	{ callee = "", descriptor }: Plan,
	values: readonly string[],
) {
	const parts = [callee];
	let named = false;
	for (const [i, argument] of (descriptor?.arguments ?? []).entries()) {
		const value = values[i] ?? "";
		named ||= !value || argument.editor === "feed";
		if (!value) continue;
		const code: string = literalCode(argument, value);
		parts.push(named ? argument.label + "=" + code : code);
	}
	return parts.join(" ");
}
/** The source after one command that the server's planner accepted. */
function rewrite(
	source: string,
	bindings: readonly Binding[],
	command: Command,
	check: Plan,
) {
	const target = (id: string) => {
		const binding = bindings.find((b) => b.id === id);
		if (!binding) throw Error("Unknown card.");
		return binding;
	};
	const replace = (id: string, expression: string) => {
		const { from, expression: before } = target(id);
		return (
			source.slice(0, from) + expression + source.slice(from + before.length)
		);
	};
	switch (command.kind) {
		case "setSource":
			return command.source;
		case "rename": {
			const { name } = target(command.nodeId);
			if (bindings.some((b) => b.name === command.name))
				throw Error("Name already exists.");
			return rename(source, name, command.name);
		}
		case "setExpression":
			return replace(command.nodeId, command.expression);
		case "configure":
			return replace(command.nodeId, callText(check, command.values));
		case "create": {
			const last = bindings.at(-1);
			const end = last ? last.from + last.expression.length : 0;
			const indent = source.includes("main =") ? "    " : "";
			const line =
				indent + command.name + " = " + callText(check, command.values);
			return source.slice(0, end) + "\n" + line + source.slice(end);
		}
		case "setInput":
		case "swapInputs": {
			// Both replacements of a swap can be in one expression.
			const changed = new Map<string, string[]>();
			for (const { target: port, after } of check.replacements ?? []) {
				const { nodeId, portId } = port;
				const text = changed.get(nodeId) ?? words(target(nodeId).expression);
				const index =
					portId === "self"
						? 0
						: portId.startsWith("#")
							? Number(portId.slice(1))
							: text.findIndex((w) => w.startsWith(portId + "="));
				text[index] =
					portId === "self"
						? after + (text[0]?.slice(text[0].indexOf(".")) ?? "")
						: portId.startsWith("#")
							? after
							: portId + "=" + after;
				changed.set(nodeId, text);
			}
			const [[id, text] = []] = changed;
			if (!id || !text || changed.size !== 1)
				throw Error("The test double can only rewire one card.");
			return replace(id, text.join(" "));
		}
	}
	throw Error("The test double cannot evaluate " + command.kind + ".");
}

function openProject(
	editable: boolean,
	initial: string,
	evaluate: () => Promise<void>,
	widgets: () => readonly ArgumentControl[],
	save: (source: string) => void,
) {
	let count = 0;
	const next = () => "node-" + ++count;
	const graphId = crypto.randomUUID();
	const session = { snapshot: suggestions, controlVersion: "1" };
	function project(
		source: string,
		bindings: readonly Binding[],
		revision: number,
	) {
		const values = new Map<string, Value>();
		const nodes: (GraphNode & { call?: object })[] = [];
		const steps: Step[] = [];
		for (const [index, b] of bindings.entries()) {
			const earlier = bindings.slice(0, index);
			const { callee, method, receiver, args } = analyse(b.expression, earlier);
			const result = evaluateStep(b, earlier, values);
			values.set(b.id, result);
			const input = (id: string, from: Binding, offset?: number) => ({
				id,
				type: nodes.find((n) => n.id === from.id)?.outputs[0]?.type ?? "Any",
				role:
					offset === undefined ? ("primary" as const) : ("secondary" as const),
				required: true,
				...(offset !== undefined && { offset }),
				binding: {
					kind: "connection" as const,
					source: { nodeId: from.id, portId: "result" },
				},
			});
			const inputs = receiver ? [input("self", receiver)] : [];
			for (const [i, a] of args.entries()) {
				const feed = earlier.find((e) => e.name === a.code);
				if (feed) inputs.push(input(a.name ?? "#" + (i + 1), feed, a.offset));
			}
			nodes.push({
				id: b.id,
				name: b.name,
				expression: b.expression,
				...(method && { call: { callee, args } }),
				inputs,
				outputs: [
					{
						id: "result",
						type: result.kind === "table" ? tableType : integerType,
					},
				],
			});
			steps.push({
				id: b.id,
				name: b.name,
				expression: b.expression,
				range: { from: b.from, to: b.from + b.expression.length },
				...(receiver && {
					member: {
						argument: "self",
						call: b.expression.slice(receiver.name.length + 1),
					},
				}),
				result: preview(result),
				bindings: inputs.map(({ id: argument, offset = 0, binding }) => ({
					argument,
					offset,
					stepId: binding.source.nodeId,
					kind:
						values.get(binding.source.nodeId)?.kind === "table"
							? "table"
							: "scalar",
				})),
			});
		}
		const graph: GraphSnapshot = {
			graphId,
			revision,
			nodes,
			capabilities: {
				source: true,
				execution: true,
				history: true,
				...(editable && {
					rename: true,
					setExpression: true,
					createSource: true,
					editSource: true,
					connect: true,
				}),
			},
			imports: ["Standard.Base", "Standard.Table", "Standard.Table.Table"],
			importBindings: ["Standard.Base", "Standard.Table"].map((from) => ({
				from,
				hidden: [],
			})),
		} as GraphSnapshot;
		if (editable) {
			const connect = wireSources(suggestions, graph);
			for (const node of nodes) {
				if (!node.call) continue;
				const descriptor = callChoices(session, graph, node)?.[0];
				connect(node, descriptor);
				if (descriptor?.arguments.length && !descriptor.unavailable)
					Object.assign(node, { parameters: descriptor });
			}
		}
		const snapshot: WorkflowSnapshot = { source, logs: [], steps };
		return { bindings, graph, snapshot };
	}
	let state = project(initial, parse(initial, [], next), 0);
	const past: (typeof state)[] = [];
	const future: (typeof state)[] = [];
	let busy = false;
	let refreshed = false;
	const live = controlQueries(
		session,
		{ widgets: async () => widgets() },
		() => state.graph,
	);
	const reply = () => ({
		graph: state.graph,
		snapshot: state.snapshot,
		controlVersion: session.controlVersion,
		historyPosition: past.length,
		canUndo: past.length > 0,
		canRedo: future.length > 0,
	});
	async function apply(source: string, bindings: readonly Binding[]) {
		await evaluate();
		state = project(source, bindings, state.graph.revision + 1);
		save(source);
	}
	return {
		disconnected: false,
		get controlVersion() {
			return session.controlVersion;
		},
		read: reply,
		status({ revision }: { revision?: number }) {
			if (!refreshed || busy || revision !== state.graph.revision) return;
			refreshed = false;
			state = { ...state, graph: { ...state.graph } };
			return { graph: state.graph };
		},
		refresh() {
			refreshed = true;
			session.controlVersion = String(Number(session.controlVersion) + 1);
		},
		discover(
			query: { controls?: unknown; search?: unknown },
			signal?: AbortSignal,
		) {
			if (query.controls)
				return busy || !editable
					? { kind: "unavailable", message: "Controls unavailable." }
					: live.read(query, signal);
			const result = discover(session, state.graph, query);
			if (result.kind === "components" && !query.search)
				result.version = suggestions.currentVersion;
			return result;
		},
		async commit(edit: GraphEdit, upload?: unknown) {
			if (busy)
				return { status: "rejected", message: "An edit is in progress." };
			const check = plan(session, state.graph, edit);
			if (check.status !== "ready") return check;
			if (upload)
				return {
					status: "rejected",
					message: "The test double cannot store a file.",
				};
			const command = edit.commands[0] as Command;
			busy = true;
			try {
				const { bindings: before } = state;
				let source: string;
				let bindings: readonly Binding[];
				try {
					source = rewrite(state.snapshot.source, before, command, check);
					if (source === state.snapshot.source) return { status: "unchanged" };
					const known =
						command.kind === "rename"
							? before.map((b) =>
									b.id === command.nodeId ? { ...b, name: command.name } : b,
								)
							: before;
					bindings = parse(source, known, next);
				} catch (error) {
					if ((error as { code?: string }).code) throw error;
					return { status: "rejected", message: (error as Error).message };
				}
				const previous = state;
				await apply(source, bindings);
				past.push(previous);
				future.length = 0;
				const added =
					command.kind === "create" &&
					state.graph.nodes.find((n) => n.name === command.name);
				return {
					status: "committed",
					revision: state.graph.revision,
					description: check.description,
					affected: added ? [added.id] : check.affected,
					...reply(),
				};
			} finally {
				busy = false;
			}
		},
		async history(
			action: "undo" | "redo",
			{ graphId, baseRevision }: { graphId: string; baseRevision: number },
		) {
			const { revision } = state.graph;
			if (busy || graphId !== state.graph.graphId || baseRevision !== revision)
				return { status: "conflict", revision };
			const [from, to] = action === "undo" ? [past, future] : [future, past];
			const target = from.at(-1);
			if (!target) return { status: "unchanged" };
			busy = true;
			try {
				const previous = state;
				await apply(target.snapshot.source, target.bindings);
				from.pop();
				to.push(previous);
				return {
					status: "committed",
					description: action,
					affected: [],
					revision: state.graph.revision,
					...reply(),
				};
			} finally {
				busy = false;
			}
		},
		async close() {},
	};
}

/** A selected file travels as a Blob, after a line of JSON that describes the edit. */
const bytes = async (body: RequestInit["body"]) =>
	body instanceof Blob
		? Buffer.from(await body.arrayBuffer())
		: Buffer.from(String(body));

/** Send a browser request to the server's handler without opening a port. */
export function requestInProcess(
	routes: (request: unknown, response: unknown) => Promise<void>,
	url: string,
	init: RequestInit,
) {
	const { signal } = init;
	signal?.throwIfAborted();
	const host = "127.0.0.1:4174";
	// A browser adds the last two headers itself.
	const headers = Object.fromEntries(new Headers(init.headers));
	const request = Object.assign(
		(async function* () {
			yield await bytes(init.body);
		})(),
		{
			url: url.replace("/api/studio", ""),
			method: init.method,
			headers: { ...headers, host, origin: "http://" + host },
			socket: { remoteAddress: "127.0.0.1", localPort: 4174 },
		},
	);
	return new Promise<Response>((resolve, reject) => {
		let status = 500;
		// The server also listens for a client that leaves before its answer.
		const response = Object.assign(new EventEmitter(), {
			destroyed: false,
			writeHead(code: number) {
				status = code;
			},
			end(text: string) {
				resolve(new Response(text, { status }));
			},
		});
		signal?.addEventListener("abort", () => {
			response.destroyed = true;
			response.emit("close");
			reject(signal.reason);
		});
		routes(request, response).catch(reject);
	});
}

/** A stand-in for the local server. Pass `fetch` to the client under test. */
export function ensoDouble({ editable = true, source = opened } = {}) {
	const requests: { method: string; body: unknown }[] = [];
	let stale = false;
	let gate: Promise<void> | undefined;
	let drop = () => {};
	const dropped = () =>
		new Promise<never>((_, reject) => {
			drop = () => reject(new TypeError("Failed to fetch"));
		});
	let offered: readonly ArgumentControl[] = [];
	let project: ReturnType<typeof openProject> | undefined;
	async function start(
		_signal: AbortSignal,
		saved: string | undefined,
		save: (source: string) => void,
	) {
		project = openProject(
			editable,
			saved ?? source,
			async () => {
				const wait = gate;
				gate = undefined;
				await wait;
			},
			() => offered,
			save,
		);
		return project;
	}
	// The blank project opens with the same sample as the other one.
	const routes = projectRoutes(temporaryProjects(start), undefined, editable);
	async function fetch(url: string, init: RequestInit) {
		const method = url.replace("/api/studio/", "");
		if (init.body instanceof Blob) {
			const [json = "", ...file] = (await bytes(init.body))
				.toString()
				.split("\n");
			requests.push({
				method,
				body: { ...JSON.parse(json), file: file.join("\n") },
			});
		} else requests.push({ method, body: JSON.parse(String(init.body)) });
		if (stale) {
			stale = false;
			return Response.json({ status: "conflict", revision: 9 });
		}
		return Promise.race([requestInProcess(routes, url, init), dropped()]);
	}
	return {
		fetch,
		requests,
		sent: (method: string) => requests.filter((r) => r.method === method),
		/** Pause the next evaluation until it is released or fails. */
		hold() {
			let release!: () => void;
			let fail!: (error: Error) => void;
			gate = new Promise<void>((resolve, reject) => {
				release = resolve;
				fail = reject;
			});
			// It can fail before the request reaches evaluation, or after the client has gone.
			gate.catch(() => {});
			return { release, fail: () => fail(reverted()) };
		},
		/** The connection drops, so the reply to the latest request never arrives. The
		 * server still finishes it, as the real one does. */
		drop: () => drop(),
		/** What the server has saved, whether or not the client heard. */
		saved: () => project?.read().snapshot.source,
		/** Answer the next request as if the project had moved on. One tab owns a
		 * project, so the server cannot be brought to this state from outside. */
		conflict() {
			stale = true;
		},
		/** The engine stops, so the server ends the session on the next request. */
		disconnect() {
			if (project) project.disconnected = true;
		},
		/** What the engine answers when asked for live argument choices from now on. */
		offer(controls: readonly ArgumentControl[]) {
			offered = controls;
		},
		/** Suggestions changed, so the next status check carries new controls. */
		refresh: () => project?.refresh(),
		stop: () => routes.close(),
	};
}
