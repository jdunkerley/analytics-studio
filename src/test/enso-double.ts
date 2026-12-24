import { Buffer } from "node:buffer";
import type {
	GraphEdit,
	GraphNode,
	GraphSnapshot,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
// Routing, request limits, ownership and planning are the server's own code.
// Evaluation is simulated, because it needs an Enso engine. The rest of
// openProject is copied by hand from server/enso/project.mjs and can drift: the
// busy flag, history stacks, reply shapes, history conflicts and status refresh.
// It does not simulate a rollback that fails (HTTP 503), stored files or live
// argument choices, and its logs are always
// empty, as the server's are, so log assertions prove nothing here.
// @ts-expect-error The server is plain JavaScript.
import { discover, plan } from "../../server/enso/commands.mjs";
// @ts-expect-error The server is plain JavaScript.
import { projectRoutes } from "../../server/enso/transport.mjs";

type Command =
	| GraphEdit["commands"][number]
	| { readonly kind: "setSource"; readonly source: string };
interface Binding {
	readonly id: string;
	readonly name: string;
	readonly expression: string;
}
const opened = "trips = table\nrides = table\ncount = trips.row_count";
const reverted = () =>
	Object.assign(Error("Evaluation failed."), { code: "ENSO_EDIT_REVERTED" });

/** One binding per line, such as `count = trips.row_count`. IDs follow names. */
function parse(source: string, known: readonly Binding[], next: () => string) {
	const bindings: Binding[] = [];
	for (const line of source.split("\n")) {
		if (!line.trim() || line.startsWith("#")) continue;
		const [, name, expression] = /^(\w+) = (.+)$/.exec(line) ?? [];
		if (!name || !expression || bindings.some((b) => b.name === name))
			throw reverted();
		const id = known.find((b) => b.name === name)?.id ?? next();
		bindings.push({ id, name, expression });
	}
	return bindings;
}
const receiver = (bindings: readonly Binding[], b: Binding) =>
	bindings.find((other) => b.expression.startsWith(other.name + "."));

function rewrite(bindings: readonly Binding[], command: Command) {
	const target = (id: string) => {
		const binding = bindings.find((b) => b.id === id);
		if (!binding) throw Error("Unknown card.");
		return binding;
	};
	const replace = (id: string, change: Partial<Binding>) =>
		bindings.map((b) => (b.id === id ? { ...b, ...change } : b));
	switch (command.kind) {
		case "rename": {
			const { name } = target(command.nodeId);
			if (bindings.some((b) => b.name === command.name))
				throw Error("Name already exists.");
			return replace(command.nodeId, { name: command.name }).map((b) =>
				b.expression.startsWith(name + ".")
					? { ...b, expression: command.name + b.expression.slice(name.length) }
					: b,
			);
		}
		case "setExpression":
			target(command.nodeId);
			return replace(command.nodeId, { expression: command.expression });
		case "setInput": {
			if (command.binding.kind !== "connection") break;
			const from = receiver(bindings, target(command.target.nodeId));
			const to = target(command.binding.source.nodeId);
			const { expression } = target(command.target.nodeId);
			return replace(command.target.nodeId, {
				expression: to.name + expression.slice(from?.name.length),
			});
		}
	}
	throw Error("The test double cannot evaluate " + command.kind + ".");
}

function openProject(editable: boolean, evaluate: () => Promise<void>) {
	let count = 0;
	const next = () => "node-" + ++count;
	const graphId = crypto.randomUUID();
	const session = { snapshot: { entries: [] } };
	function project(
		source: string,
		bindings: readonly Binding[],
		revision: number,
	) {
		const nodes: GraphNode[] = bindings.map((b) => {
			const from = receiver(bindings, b);
			return {
				id: b.id,
				name: b.name,
				expression: b.expression,
				inputs: from
					? [
							{
								id: "self",
								type: "Table",
								role: "primary",
								required: true,
								binding: {
									kind: "connection",
									source: { nodeId: from.id, portId: "result" },
								},
							},
						]
					: [],
				outputs: [
					{
						id: "result",
						type: b.expression === "table" ? "Table" : "Integer",
					},
				],
			};
		});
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
		};
		const snapshot: WorkflowSnapshot = {
			source,
			logs: [],
			steps: nodes.map(({ id, name, expression = "", inputs }) => ({
				id,
				name,
				expression,
				result: { kind: "scalar", value: expression.length },
				bindings: inputs.flatMap(({ id: argument, binding }) =>
					binding.kind === "connection"
						? [{ argument, kind: "table", stepId: binding.source.nodeId }]
						: [],
				),
			})),
		};
		return { bindings, graph, snapshot };
	}
	let state = project(opened, parse(opened, [], next), 0);
	const past: (typeof state)[] = [];
	const future: (typeof state)[] = [];
	let busy = false;
	let refreshed = false;
	const reply = () => ({
		graph: state.graph,
		snapshot: state.snapshot,
		historyPosition: past.length,
		canUndo: past.length > 0,
		canRedo: future.length > 0,
	});
	async function apply(source: string, bindings: readonly Binding[]) {
		await evaluate();
		state = project(source, bindings, state.graph.revision + 1);
	}
	return {
		disconnected: false,
		read: reply,
		status({ revision }: { revision?: number }) {
			if (!refreshed || busy || revision !== state.graph.revision) return;
			refreshed = false;
			state = { ...state, graph: { ...state.graph } };
			return { graph: state.graph };
		},
		refresh() {
			refreshed = true;
		},
		discover: (query: unknown) => discover(session, state.graph, query),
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
				let source: string;
				let bindings: readonly Binding[];
				if (command.kind === "setSource") {
					({ source } = command);
					if (source === state.snapshot.source) return { status: "unchanged" };
					bindings = parse(source, state.bindings, next);
				} else {
					try {
						bindings = rewrite(state.bindings, command);
					} catch (error) {
						return { status: "rejected", message: (error as Error).message };
					}
					source = bindings
						.map((b) => b.name + " = " + b.expression)
						.join("\n");
				}
				const previous = state;
				await apply(source, bindings);
				past.push(previous);
				future.length = 0;
				return {
					status: "committed",
					revision: state.graph.revision,
					description: check.description,
					affected: check.affected,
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
		signal?.addEventListener("abort", () => reject(signal.reason));
		let status = 500;
		const response = {
			writeHead(code: number) {
				status = code;
			},
			end(text: string) {
				resolve(new Response(text, { status }));
			},
		};
		routes(request, response).catch(reject);
	});
}

/** A stand-in for the local server. Pass `fetch` to the client under test. */
export function ensoDouble({ editable = true } = {}) {
	const requests: { method: string; body: unknown }[] = [];
	let stale = false;
	let gate: Promise<void> | undefined;
	let project: ReturnType<typeof openProject> | undefined;
	async function start() {
		project = openProject(editable, async () => {
			const wait = gate;
			gate = undefined;
			await wait;
		});
		return project;
	}
	// The blank project opens with the same sample as the other one.
	const routes = projectRoutes(start, undefined, editable);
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
		return requestInProcess(routes, url, init);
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
		/** Answer the next request as if the project had moved on. One tab owns a
		 * project, so the server cannot be brought to this state from outside. */
		conflict() {
			stale = true;
		},
		/** The engine stops, so the server ends the session on the next request. */
		disconnect() {
			if (project) project.disconnected = true;
		},
		/** Suggestions changed, so the next status check carries new controls. */
		refresh: () => project?.refresh(),
		stop: () => routes.close(),
	};
}
