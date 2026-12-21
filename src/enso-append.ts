export function ensoInteger(value: unknown): number | undefined {
	if (typeof value === "string" && /^-?(0|[1-9][0-9]*)$/.test(value))
		value = Number(value);
	return typeof value === "number" && Number.isSafeInteger(value)
		? value
		: undefined;
}

export function identifier(name: string) {
	if (
		typeof name !== "string" ||
		!/^[a-z][a-zA-Z0-9_]*$/.test(name) ||
		[
			"type",
			"import",
			"export",
			"from",
			"as",
			"all",
			"hiding",
			"case",
			"of",
			"private",
			"foreign",
			"in",
		].includes(name)
	)
		throw Error("Invalid identifier.");
	return name;
}

export function argumentsFor(
	parameters: readonly { optional?: boolean }[],
	values: readonly unknown[],
) {
	if (!Array.isArray(values) || values.length > parameters.length)
		throw Error("Unexpected method arguments.");
	const args = [];
	for (const [i, param] of parameters.entries()) {
		const value = values[i];
		if (i >= values.length || value === "") {
			if (!param.optional) throw Error("A required value is missing.");
			continue;
		}
		if (args.length !== i)
			throw Error("Only trailing defaults may be omitted.");
		const parsed = ensoInteger(value);
		if (parsed === undefined) throw Error("Expected a safe integer.");
		args.push(parsed);
	}
	return args;
}

export function validateAppend(
	nodes: readonly { name: string }[],
	name: string,
	parameters: readonly { optional?: boolean }[],
	values: readonly unknown[],
	source = false,
) {
	identifier(name);
	if (nodes.some((n) => n.name === name)) throw Error("Name already exists.");
	if (!source) argumentsFor(parameters, values);
	else if (
		!Array.isArray(values) ||
		values.length !== 1 ||
		typeof values[0] !== "string" ||
		!values[0].trim()
	)
		throw Error("Enter the table columns.");
}
