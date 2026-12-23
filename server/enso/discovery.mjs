import { discoverGraph } from "../../sdk/src/discovery.ts";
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

/** The scope comes from the active project and expression, never from the browser. */
export function methods(snapshot, { receivers, modules, sources = false }) {
	const choices = [];
	const seen = new Set();
	for (const { suggestion: s } of snapshot.entries) {
		if (
			!(s.type === "method" || (sources && s.type === "constructor")) ||
			!!(s.isStatic || s.type === "constructor") !== sources ||
			s.fromCatalogue ||
			(!sources && !receivers.includes(s.selfType)) ||
			!(
				modules.includes(s.module) ||
				s.reexports?.some((m) => modules.includes(m)) ||
				(s.reexport && modules.includes(s.reexport))
			)
		)
			continue;
		const args = s.arguments
			.filter((a, i) => i !== 0 || a.name !== "self")
			.map(argument);
		const receiver = s.selfType ?? s.returnType ?? s.module;
		// Defaults and the ordering of suggested values can change independently of a signature.
		const signature = args.map(({ label, type }) => [label, type]);
		const key = JSON.stringify([s.module, receiver, s.name, signature]);
		if (seen.has(key)) continue;
		seen.add(key);
		choices.push({
			key,
			receiverType: sources ? undefined : receiver,
			qualifiedName: `${s.module}.${s.name}`,
			name: s.name,
			label: sources ? receiver.split(".").at(-1) + "." + s.name : s.name,
			category: s.module,
			aliases: [receiver, s.module],
			result: s.returnType,
			documentation: s.documentation,
			arguments: args,
			defaults: args.map(() => ""),
		});
	}
	return choices;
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

// The fixture imports Standard.Base and Standard.Table. Include the receiver's
// defining module, local methods and extensions exported by those imports.
export function discoverMethods(session, graph, request) {
	const validation = discoverGraph(graph, request, undefined, () => []);
	if (validation.kind !== "components") return validation;
	const source =
		request.context?.kind === "source" && graph.capabilities?.createSource;
	if (!source && request.context?.kind !== "append")
		return { kind: "unavailable", message: "Output unavailable." };
	const snapshot = session.snapshot;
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
		const components = methods(snapshot, {
			sources: true,
			receivers: [],
			modules: graph.imports ?? [],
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
	const components = receiverMethods(snapshot, graph, node, parents);
	if (!graph.capabilities?.editSource)
		return { kind: "components", components };
	return editableChoices(components, graph, request.context, parents);
}
function receiverMethods(snapshot, graph, node, parents) {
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
	const components = methods(snapshot, { receivers, modules }).map((d) => ({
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
	const competingSources = (callee) =>
		methods(snapshot, {
			sources: true,
			receivers: [],
			modules: graph.imports ?? [],
		}).filter((d) => d.label === callee).length > 1;
	return (node, descriptor) => {
		if (!descriptor) {
			const input = node.inputs.find((p) => p.id === "self");
			const reject = () => {
				for (const input of node.inputs) input.compatibleSources = [];
			};
			if (!input && competingSources(node.call.callee)) reject();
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
