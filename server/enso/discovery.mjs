import { parse } from "yaml";
import { discoverGraph } from "../../sdk/src/discovery.ts";
import { componentRank, normalizeSearch } from "../../sdk/src/search.ts";
import { argumentPort } from "./graph.mjs";
import { displayValue, widgetFor } from "./literals.mjs";

function argument({ name, reprType, hasDefault, defaultValue, tagValues }) {
	const optional = hasDefault && !defaultValue?.startsWith("Missing_Argument.");
	if (widgetFor({ label: name, choices: [] }) === "password")
		return {
			label: name,
			type: reprType,
			optional,
			choices: [],
			widget: "password",
		};
	return {
		label: name,
		type: reprType,
		optional,
		choices: tagValues ?? [],
		...(optional && defaultValue != null
			? { defaultExpression: defaultValue }
			: {}),
	};
}

const docs = new WeakMap();
function metadata(s) {
	const raw = s.documentation;
	if (!raw) return {};
	const cached = docs.get(s);
	if (cached?.raw === raw) return cached.value;
	const plain = () => {
		const value = { documentation: raw };
		docs.set(s, { raw, value });
		return value;
	};
	const match = /^\s*---[ \t]*\r?\n([\s\S]*?)^[ \t]*---[ \t]*(?:\r?\n|$)/m.exec(
		raw,
	);
	if (match?.index !== 0) return plain();
	let data;
	try {
		data = parse(match[1], { maxAliasCount: 0, logLevel: "silent" });
	} catch {
		return plain();
	}
	const value = {
		documentation: raw.slice(match[0].length).trim(),
		group: typeof data?.group === "string" ? data.group : undefined,
		private: data?.private === true || data?.internal === true,
		aliases: Array.isArray(data?.aliases)
			? data.aliases.filter((x) => typeof x === "string")
			: [],
		suggestedRank: Number.isFinite(data?.suggested)
			? data.suggested
			: undefined,
	};
	docs.set(s, { raw, value });
	return value;
}
function compactSignature(args, result) {
	const short = (type) =>
		type?.replace(/\b(?:[a-zA-Z_]\w*\.)+([a-zA-Z_]\w*)/g, "$1");
	const inputs = args
		.map(
			(a) =>
				a.label +
				(a.type ? ": " + short(a.type) : "") +
				(a.defaultExpression ? " = " + a.defaultExpression : ""),
		)
		.join(", ");
	return (inputs || "No arguments") + (result ? " → " + short(result) : "");
}
// A library can reexport a type or a module without repeating the export on
// every static method. Match the exact owner, never its siblings or extensions.
function sourceOwners(snapshot, modules, bindings = []) {
	// Enso can report static methods on both a module and its same-named type.
	const typeModules = new Map();
	for (const { suggestion: s } of snapshot.entries) {
		if (
			s.type === "type" &&
			typeof s.module === "string" &&
			!s.fromCatalogue &&
			s.module.endsWith("." + s.name)
		)
			typeModules.set(s.module + "." + s.name, s.module);
	}
	const names = new Map();
	const ambiguous = new Set();
	function reserve(id, name = id.split(".").at(-1)) {
		id = typeModules.get(id) ?? id;
		if (names.has(name) && names.get(name) !== id) ambiguous.add(name);
		names.set(name, id);
	}
	const stars = bindings.filter((b) => b.from);

	// Only wildcard imports introduce their exports unqualified.
	const roots = new Set(
		modules
			.filter((m) =>
				bindings.length
					? stars.some((b) => b.from === m && !b.hidden.length)
					: m.split(".").length === 2,
			)
			.flatMap((m) => [m, m + ".Main"]),
	);
	const owners = new Map();
	const named = new Map();
	for (const { suggestion: s } of snapshot.entries) {
		if (
			typeof s.module !== "string" ||
			(s.type !== "module" && s.type !== "type") ||
			s.fromCatalogue ||
			s.isInternal ||
			s.isPrivate
		)
			continue;

		const owner = s.type === "module" ? s.module : s.module + "." + s.name;
		const exports = [s.reexport, ...(s.reexports ?? [])];
		const visible = exports.some((m) => roots.has(m));
		for (const path of exports) {
			if (typeof path !== "string" || !path) continue;
			const key =
				path.replace(/^([^.]+\.[^.]+)\.Main$/, "$1") +
				"." +
				owner.split(".").at(-1);
			if (!named.has(key)) named.set(key, new Set());
			named.get(key).add(owner);
		}
		// Documentation can hide a name in the picker without removing it from Enso scope.
		if (
			visible ||
			stars.some(
				(b) =>
					!b.hidden.includes(owner.split(".").at(-1)) &&
					((s.module === b.from && s.type === "type") ||
						exports.includes(b.from) ||
						exports.includes(b.from + ".Main")),
			)
		)
			reserve(owner);
		if (visible && !metadata(s).private) owners.set(owner, s.module);
	}
	for (const { suggestion: s } of snapshot.entries) {
		if (
			s.type === "method" &&
			s.isStatic &&
			s.selfType &&
			!s.fromCatalogue &&
			modules.includes(s.module)
		)
			reserve(s.selfType);
	}
	for (const b of bindings) {
		if (!b.name) continue;
		for (const owner of named.get(b.path) ?? [b.path]) reserve(owner, b.name);
	}
	return { byId: owners, ambiguous, roots };
}

/** The scope comes from the active project and expression, never from the browser. */
function* candidates(
	snapshot,
	{
		receivers,
		modules,
		sources = false,
		includePrivate = false,
		external = false,
		owners,
	},
) {
	const inScope = (m) =>
		modules.includes(m) && (!owners || owners.roots.has(m));
	for (const { suggestion: s } of snapshot.entries) {
		if (
			typeof s.module !== "string" ||
			!(s.type === "method" || (sources && s.type === "constructor")) ||
			!!(s.isStatic || s.type === "constructor") !== sources ||
			s.fromCatalogue ||
			(!sources && !receivers.includes(s.selfType)) ||
			external ===
				!!(
					modules.includes(s.module) ||
					(s.isStatic &&
						s.selfType &&
						owners?.byId.get(s.selfType) === s.module) ||
					s.reexports?.some(inScope) ||
					(s.reexport && inScope(s.reexport))
				)
		)
			continue;
		const info = metadata(s);
		if ((s.isPrivate || s.isInternal || info.private) && !includePrivate)
			continue;
		const library = s.module.split(".").slice(0, 2).join(".");
		const id = info.group?.includes(".")
			? info.group
			: library + "." + info.group;
		const order = info.group
			? snapshot.groups?.findIndex(
					(g) =>
						typeof g?.library === "string" &&
						typeof g.name === "string" &&
						g.library + "." + g.name === id,
				)
			: undefined;
		const group = snapshot.groups?.[order];

		const receiver = s.selfType ?? s.returnType ?? s.module;
		yield {
			s,
			receiver,
			summary: {
				...(info.private || s.isPrivate || s.isInternal
					? { private: true }
					: {}),
				...(owners?.ambiguous.has(receiver.split(".").at(-1))
					? { unavailable: "Ambiguous source name. Qualify it in Code." }
					: {}),
				receiverType: sources ? undefined : receiver,
				qualifiedName: s.module + "." + s.name,
				name: s.name,
				label: sources ? receiver.split(".").at(-1) + "." + s.name : s.name,
				category: group?.name ?? "",
				...(group ? { groupOrder: order, groupId: id } : {}),
				suggestedRank: info.suggestedRank,
				aliases: [receiver, s.module, ...(info.aliases ?? [])],
				result: s.returnType,
				documentation: info.documentation,
			},
		};
	}
}
// Adapter-only identity survives descriptor spreads without entering the JSON contract.
export const methodPointer = Symbol("Enso method pointer");
function* descriptors(items) {
	const seen = new Set();
	for (const { s, receiver, summary } of items) {
		const args = (s.arguments ?? [])
			.filter((a, i) => i !== 0 || a.name !== "self")
			.map(argument);
		// Defaults and the ordering of suggested values can change independently of a signature.
		const signature = args.map(({ label, type }) => [label, type]);
		const key = JSON.stringify([s.module, receiver, s.name, signature]);
		if (seen.has(key)) continue;
		seen.add(key);
		yield {
			...summary,
			[methodPointer]: { module: s.module, definedOnType: receiver },
			key,
			compactSignature: compactSignature(args, s.returnType),
			arguments: args,
			defaults: args.map(() => ""),
		};
	}
}
export function methods(snapshot, scope) {
	return [...descriptors(candidates(snapshot, scope))];
}
function typeParents(snapshot) {
	const parents = new Map();
	for (const { suggestion: s } of snapshot.entries)
		if (s.type === "type" && s.parentType && !s.fromCatalogue)
			parents.set(s.module + "." + s.name, s.parentType);
	return parents;
}
function outputTypes(node, parents) {
	const types = new Set([
		...node.outputs.map((o) => o.type),
		...(node.receiverTypes ?? []),
	]);
	for (const type of types) {
		const parent = parents.get(type);
		if (parent) types.add(parent);
	}
	return types;
}
function* boundArguments(call, args) {
	let positional = 0,
		named = false;
	for (const [index, arg] of call.args.entries()) {
		const i = arg.name
			? args.findIndex((a) => a.label === arg.name)
			: positional++;
		// A positional argument after a named one may bind a different parameter.
		const ambiguous = named && !arg.name;
		named ||= !!arg.name;
		yield { arg, i, ambiguous, port: argumentPort(arg.name, index) };
	}
}
function editableChoices(components, graph, context, parents) {
	if (!graph.capabilities?.editSource)
		return { kind: "components", components };
	const target = context.configureNodeId;
	const index =
		target === undefined
			? graph.nodes.length
			: graph.nodes.findIndex((n) => n.id === target);
	const existing = graph.nodes[index];
	const receiver = graph.nodes.find((n) => n.id === context.producer?.nodeId);
	const producers = graph.nodes
		.slice(0, index)
		.map((n) => ({ name: n.name, types: outputTypes(n, parents) }));
	const choices = [];
	const spelling = (d) => (receiver ? receiver.name + "." + d.name : d.label);
	const counts = new Map();
	for (const d of components) {
		const key = spelling(d);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	for (const d of components) {
		// Hide private methods from browsing, but keep controls on existing calls.
		if (d.private && target === undefined) continue;
		const callee = spelling(d);
		if (counts.get(callee) > 1)
			d.unavailable = "Ambiguous call. Qualify it in Code.";
		if (!/^[a-zA-Z][\w]*\.[a-zA-Z][\w]*$/.test(callee)) {
			d.unavailable = "Use Code for this call.";
		}
		if (
			target !== undefined &&
			(!existing?.call || existing.call.callee !== callee)
		)
			continue;
		const args = d.arguments.map((a) => {
			const types = a.type?.split(/\s*\|\s*/) ?? [];
			const table = types.includes("Standard.Table.Table.Table");
			const text =
				types.length === 1 && types[0] === "Standard.Base.Data.Text.Text";
			const feeds =
				a.widget === "password"
					? []
					: producers
							.filter((n) => types.some((t) => n.types.has(t)))
							.map((n) => n.name);
			const tags = types.includes("Standard.Base.Data.Boolean.Boolean")
				? ["True", "False", ...a.choices]
				: a.choices;
			const editor =
				table && types.length === 1
					? "feed"
					: text && !tags.length
						? "text"
						: "expression";
			return {
				...a,
				feeds,
				widget: widgetFor(a),
				...(!receiver &&
					a.widget !== "password" &&
					// A folder argument has the same types as a file argument.
					a.label !== "directory" &&
					types.includes("Standard.Base.System.File.File") &&
					types.includes("Standard.Base.Data.Text.Text") && {
						file: { accept: ".csv" },
					}),
				editor,
				choices:
					widgetFor(a) === "boolean"
						? feeds
						: [...new Set([...feeds, ...tags])],
				literal: editor !== "feed",
			};
		});
		if (args.some((a) => a.widget === "password" && !a.optional))
			d.unavailable = "Secure binding unavailable.";
		const defaults = args.map(() => "");
		if (existing) {
			for (const { arg, i, port, ambiguous } of boundArguments(
				existing.call,
				args,
			)) {
				if (ambiguous || i < 0 || !args[i] || defaults[i]) {
					d.unavailable = "Edit this call in Code.";
					break;
				}
				if (
					existing.inputs?.some(
						(input) => input.id === port && input.binding.kind === "connection",
					)
				)
					args[i].portId = port;
				if (args[i].editor === "text" && args[i].feeds.includes(arg.code)) {
					defaults[i] = arg.code;
					continue;
				}
				if (args[i].widget === "password") {
					d.unavailable = "Secure binding unavailable.";
					break;
				}
				if (
					(args[i].editor === "text" &&
						(arg.text === undefined || /[\r\n]/.test(arg.code))) ||
					(args[i].editor === "feed" && !args[i].choices.includes(arg.code))
				) {
					args[i].editor = "expression";
					args[i].literal = true;
				}
				defaults[i] =
					args[i].editor === "text"
						? JSON.stringify(arg.text)
						: displayValue(args[i], arg.code);
			}
		}
		choices.push({ ...d, arguments: args, defaults });
	}
	if (target !== undefined && choices.length !== 1)
		return {
			kind: "unavailable",
			message: "Cannot resolve this call. Edit it in Code.",
		};
	return { kind: "components", components: choices };
}

// Rank lightweight metadata first. Resolve argument identities only up to the page boundary.
function extensions(
	snapshot,
	scope,
	search,
	version = snapshot.currentVersion,
) {
	const { text, offset = 0, limit = 40 } = search;
	if (search.version !== undefined && version !== search.version)
		return { kind: "conflict" };
	if (
		typeof text !== "string" ||
		text.length > 256 ||
		(search.keys === undefined
			? !normalizeSearch(text)
			: text !== "" ||
				!Array.isArray(search.keys) ||
				!search.keys.every((k) => typeof k === "string")) ||
		!Number.isSafeInteger(offset) ||
		offset < 0 ||
		!Number.isSafeInteger(limit) ||
		limit < 1 ||
		(offset > 0 && search.version === undefined)
	)
		return { kind: "unavailable", message: "Invalid component search." };
	const term = normalizeSearch(text);
	const keys = search.keys ? new Set(search.keys) : undefined;
	const buckets = [];
	for (const item of candidates(snapshot, { ...scope, external: true })) {
		const rank = keys
			? 0
			: componentRank(item.summary.label, item.summary, term);
		if (!Number.isFinite(rank)) continue;
		buckets[rank] ??= [];
		buckets[rank].push(item);
	}
	const components = [];
	let index = 0;
	for (const d of descriptors(buckets.flat())) {
		if (keys && !keys.has(d.key)) continue;
		if (index++ < offset) continue;
		if (components.length >= Math.min(limit, 40))
			return {
				kind: "components",
				version,
				next: offset + components.length,
				components,
			};
		components.push({
			...d,
			unavailable:
				"Browse only. Studio cannot verify this component’s import scope. Check it in Code.",
		});
	}
	return { kind: "components", version, components };
}
export function discoverMethods(session, graph, request) {
	const validation = discoverGraph(graph, request, undefined, () => []);
	if (validation.kind !== "components") return validation;
	const source =
		request.context?.kind === "source" && graph.capabilities?.createSource;
	if (!source && request.context?.kind !== "append")
		return { kind: "unavailable", message: "Output unavailable." };
	const snapshot = session.snapshot;
	if (
		request.search &&
		(!snapshot ||
			(request.search.version !== undefined &&
				request.search.version !==
					(session.suggestionVersion ?? snapshot.currentVersion)))
	)
		return { kind: "conflict" };
	if (!snapshot) {
		return {
			kind: "unavailable",
			...(session.refreshing && { retryable: true }),
			message: session.refreshing
				? "Suggestions are refreshing. Try again shortly."
				: "Suggestions out of sync. Reopen the project.",
		};
	}
	if (source) {
		const modules = graph.imports ?? [];
		const owners = graph.capabilities.editSource
			? sourceOwners(snapshot, modules, graph.importBindings)
			: undefined;
		if (request.search)
			return extensions(
				snapshot,
				{ sources: true, receivers: [], modules, owners },
				request.search,
				session.suggestionVersion,
			);
		const components = methods(snapshot, {
			sources: true,
			includePrivate: graph.capabilities.editSource,
			receivers: [],
			modules,
			owners,
		});
		if (graph.capabilities.editSource)
			return editableChoices(
				components,
				graph,
				request.context,
				typeParents(snapshot),
			);
		return {
			kind: "components",
			components: components.map((d) => ({
				...d,
				arguments: d.arguments.map((a) => ({ ...a, literal: true })),
			})),
		};
	}
	const node = graph.nodes.find(
		(n) => n.id === request.context.producer.nodeId,
	);
	const parents = typeParents(snapshot);
	const components = receiverMethods(
		snapshot,
		graph,
		node,
		parents,
		request.search,
		session.suggestionVersion,
	);
	if (request.search) return components;
	if (!graph.capabilities?.editSource)
		return { kind: "components", components };
	return editableChoices(components, graph, request.context, parents);
}
function receiverMethods(snapshot, graph, node, parents, search, version) {
	const types = outputTypes(node, parents);
	const receivers = [...types];
	const modules = [
		...(graph.imports ?? [
			"Standard.Base",
			"Standard.Table",
			"local.Studio.Main",
		]),
		...receivers.map((t) => t.slice(0, t.lastIndexOf("."))),
	];
	if (search)
		return extensions(snapshot, { receivers, modules }, search, version);
	const components = methods(snapshot, {
		receivers,
		modules,
		includePrivate: graph.capabilities?.editSource,
	}).map((d) => ({
		...d,
		arguments: d.arguments.map((a) => ({
			...a,
			literal:
				a.type?.split(" | ").includes("Standard.Base.Data.Numbers.Integer") ??
				false,
		})),
	}));
	// Keep genuine ties for the ambiguity check, including cyclic metadata.
	const ancestors = new Map();
	for (const type of receivers) {
		const chain = new Set();
		let parent = parents.get(type);
		while (parent && !chain.has(parent)) {
			chain.add(parent);
			parent = parents.get(parent);
		}
		ancestors.set(type, chain);
	}
	const hidden = new Map();
	for (const d of components) {
		for (const parent of ancestors.get(d.receiverType) ?? []) {
			if (ancestors.get(parent)?.has(d.receiverType)) continue;
			if (!hidden.has(parent)) hidden.set(parent, new Set());
			hidden.get(parent).add(d.name);
		}
	}
	const visible = components.filter(
		(d) => !hidden.get(d.receiverType)?.has(d.name),
	);
	visible.sort(
		(a, b) =>
			receivers.indexOf(a.receiverType) - receivers.indexOf(b.receiverType),
	);
	return visible;
}

export function callChoices(session, graph, node) {
	const producer = node.inputs.find((input) => input.id === "self")?.binding
		.source;
	return discoverMethods(session, graph, {
		graphId: graph.graphId,
		revision: graph.revision,
		context: {
			...(producer ? { kind: "append", producer } : { kind: "source" }),
			configureNodeId: node.id,
		},
	}).components;
}

export function wireSources(snapshot, graph) {
	const parents = typeParents(snapshot);
	const cache = new Map();
	function receiverKeys(node) {
		if (!cache.has(node.id)) {
			const keys = new Map();
			for (const d of receiverMethods(snapshot, graph, node, parents))
				keys.set(d.name, keys.has(d.name) ? undefined : d.key);
			cache.set(node.id, keys);
		}
		return cache.get(node.id);
	}
	let owners, labels;
	// The picker refuses these sources, so their arguments cannot be trusted.
	function ambiguousSource(callee) {
		if (!owners) {
			const modules = graph.imports ?? [];
			owners = sourceOwners(snapshot, modules, graph.importBindings);
			labels = new Map();
			for (const { label } of methods(snapshot, {
				sources: true,
				includePrivate: true,
				receivers: [],
				modules,
				owners,
			}))
				labels.set(label, (labels.get(label) ?? 0) + 1);
		}
		return owners.ambiguous.has(callee.split(".")[0]) || labels.get(callee) > 1;
	}
	return (node, descriptor) => {
		const input = node.inputs.find((p) => p.id === "self");
		const reject = () => {
			for (const input of node.inputs) input.compatibleSources = [];
		};
		if (!input && node.inputs.length && ambiguousSource(node.call.callee))
			return reject();
		if (!descriptor) {
			const receiver = graph.nodes.find(
				(n) => n.id === input?.binding?.source?.nodeId,
			);
			if (receiver && node.call.callee.startsWith(receiver.name + ".")) {
				const name = node.call.callee.slice(receiver.name.length + 1);
				// Missing metadata permits a type fallback. Competing methods do not.
				const ambiguous = (n) =>
					receiverKeys(n).has(name) && receiverKeys(n).get(name) === undefined;
				if (ambiguous(receiver)) reject();
				else
					input.compatibleSources = graph.nodes
						.slice(0, graph.nodes.indexOf(node))
						.filter((n) => n.outputs[0]?.type === input.type && !ambiguous(n))
						.map((n) => n.id);
			}
			return;
		}
		const earlier = graph.nodes.slice(0, graph.nodes.indexOf(node));
		for (const input of node.inputs) {
			if (input.id === "self" && descriptor.receiverType) {
				input.compatibleSources = earlier
					.filter(
						(n) => receiverKeys(n).get(descriptor.name) === descriptor.key,
					)
					.map((n) => n.id);
			}
		}
		// Form locks don't invalidate independent wire bindings. Never infer a
		// feed from a parameter that multiple arguments appear to occupy.
		const bindings = [...boundArguments(node.call, descriptor.arguments)];
		for (const { i, port, ambiguous } of bindings) {
			const input = node.inputs.find((p) => p.id === port);
			if (!input) continue;
			if (
				ambiguous ||
				bindings.some((other) => other.i === i && other.port !== port)
			) {
				input.compatibleSources = [];
				continue;
			}
			const feeds = descriptor.arguments[i]?.feeds ?? [];
			input.compatibleSources = earlier
				.filter((n) => feeds.includes(n.name))
				.map((n) => n.id);
		}
	};
}
