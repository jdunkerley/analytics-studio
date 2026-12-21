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
		const key = JSON.stringify([s.module, s.selfType, s.name, args]);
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
	if (request.graphId !== graph.graphId || request.revision !== graph.revision)
		return { kind: "conflict" };
	const output = request.context?.producer;
	const node = graph.nodes.find((n) => n.id === output?.nodeId);
	if (
		request.context?.kind !== "append" ||
		!node?.outputs.some((o) => o.id === output.portId)
	)
		return { kind: "unavailable", message: "Output unavailable." };
	const receivers = session.types.get(node.id) ?? [];
	const modules = [
		"Standard.Base",
		"Standard.Table",
		"local.Studio.Main",
		...receivers.map((t) => t.slice(0, t.lastIndexOf("."))),
	];
	const components = methods(session.snapshot, { receivers, modules }).map(
		(d) => ({
			...d,
			arguments: d.arguments.map((a) => ({
				...a,
				literal:
					a.type?.split(" | ").includes("Standard.Base.Data.Numbers.Integer") ??
					false,
			})),
		}),
	);
	return { kind: "components", components };
}
