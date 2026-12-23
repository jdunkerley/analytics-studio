import { discoverGraph } from "../../sdk/src/discovery.ts";

function argument({ name, reprType, hasDefault, defaultValue, tagValues }) {
	const optional = hasDefault && !defaultValue?.startsWith("Missing_Argument.");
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
export function methods(snapshot, { receivers, modules }) {
	const choices = [];
	const seen = new Set();
	for (const { suggestion: s } of snapshot.entries) {
		if (
			s.type !== "method" ||
			s.isStatic ||
			s.fromCatalogue ||
			!receivers.includes(s.selfType) ||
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
		// Defaults and the ordering of suggested values can change independently of a signature.
		const signature = args.map(({ label, type }) => [label, type]);
		const key = JSON.stringify([s.module, s.selfType, s.name, signature]);
		if (seen.has(key)) continue;
		seen.add(key);
		choices.push({
			key,
			receiverType: s.selfType,
			qualifiedName: `${s.module}.${s.name}`,
			name: s.name,
			label: s.name,
			category: s.module,
			aliases: [s.selfType, s.module],
			result: s.returnType,
			documentation: s.documentation,
			arguments: args,
			defaults: args.map(() => ""),
		});
	}
	return choices;
}
// The fixture imports Standard.Base and Standard.Table. Include the receiver's
// defining module, local methods and extensions exported by those imports.
export function discoverMethods(session, graph, request) {
	if (request.context?.kind !== "append")
		return { kind: "unavailable", message: "Output unavailable." };
	const snapshot = session.snapshot;
	if (!snapshot)
		return {
			kind: "unavailable",
			message: "Suggestions out of sync. Reopen the project.",
		};
	return discoverGraph(graph, request, undefined, ({ producer }) => {
		const parents = new Map();
		for (const { suggestion: s } of snapshot.entries) {
			if (s.type === "type" && s.parentType && !s.fromCatalogue)
				parents.set(`${s.module}.${s.name}`, s.parentType);
		}
		const direct = session.types.get(producer.nodeId) ?? [];
		const types = new Set(direct);
		for (const type of types) {
			const parent = parents.get(type);
			if (parent) types.add(parent);
		}
		const receivers = [...types];
		const modules = [
			"Standard.Base",
			"Standard.Table",
			"local.Studio.Main",
			...receivers.map((t) => t.slice(0, t.lastIndexOf("."))),
		];
		return methods(snapshot, { receivers, modules }).map((d) => ({
			...d,
			arguments: d.arguments.map((a) => ({
				...a,
				literal:
					a.type?.split(" | ").includes("Standard.Base.Data.Numbers.Integer") ??
					false,
			})),
		}));
	});
}
