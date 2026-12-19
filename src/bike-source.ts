import type { StepEdit } from "@analytics-studio/sdk";
export const declarations = [
	'stations = sample("Bike trips")',
	"minimum = 200",
	'busy = stations.filter(column="Trips", at_least=minimum)',
	'total = sum(busy, column="Trips")',
];

type Role = "stations" | "minimum" | "alternate" | "busy" | "total";
function numeric(text: string) {
	return /^\d+$/.test(text) && Number.isSafeInteger(Number(text));
}
interface Definition {
	id: Role;
	name: string;
	expression: string;
	range: { from: number; to: number };
	nameFrom: number;
	references: { id: Role; from: number }[];
}

// The two numeric slots follow declaration order. Reusing names needs confirmation.
export function parseBikeSource(source: string, expectedExternal?: boolean) {
	const steps: Definition[] = [];
	const names = new Set<string>();
	let threshold:
		| { from: number; token: string; stepId?: Role; value: number }
		| undefined;
	let offset = 0;
	for (const [i, line] of source.split(/\r?\n|\r/).entries()) {
		const start = offset;
		offset += line.length;
		offset += source.startsWith("\r\n", offset) ? 2 : 1;
		const code = line.split("#", 1)[0]?.trimEnd();
		if (!code?.trim()) continue;
		const fail = (message: string): never => {
			throw new Error(`Line ${i + 1} — ${message}`);
		};
		const match = /^(\s*)([A-Za-z_]\w*)(\s*=\s*)(.*)$/.exec(code);
		if (!match) return fail("Expected a named assignment.");
		const [, indent = "", name = "", equals = "", expression = ""] = match;
		if (names.has(name)) return fail(`Duplicate name: ${name}.`);
		names.add(name);
		const nameFrom = start + indent.length;
		const from = nameFrom + name.length + equals.length;
		const references: Definition["references"] = [];
		function input(id: Role, at: number) {
			const step = steps.find((item) => item.id === id);
			if (!step) return fail(`Define ${id} before using it.`);
			references.push({ id, from: from + at });
			return step.name;
		}
		let id: Role;
		if (
			expression === 'sample("Bike trips")' ||
			expression === 'input("Stations")'
		)
			id = "stations";
		else if (expression.includes(".filter(")) {
			id = "busy";
			const receiver = input("stations", 0);
			const prefix = `${receiver}.filter(column="Trips", at_least=`;
			if (!expression.startsWith(prefix) || !expression.endsWith(")"))
				return fail(`Expected ${prefix}number).`);
			const token = expression.slice(prefix.length, -1);
			const producer = steps.find(
				(s) => s.name === token && (s.id === "minimum" || s.id === "alternate"),
			);
			if (producer) input(producer.id, prefix.length);
			else if (!numeric(token))
				return fail(
					"Use an earlier number or a non-negative integer for at_least.",
				);
			threshold = {
				from: from + prefix.length,
				token,
				stepId: producer?.id,
				value: Number(producer?.expression ?? token),
			};
		} else if (expression.startsWith("sum(")) {
			id = "total";
			const expected = `sum(${input("busy", 4)}, column="Trips")`;
			if (expression !== expected) return fail(`Expected ${expected}.`);
		} else {
			if (threshold) return fail("Define numbers before the filter.");
			if (steps.some((s) => s.id === "alternate"))
				return fail("Only two numbers are supported.");
			id = steps.some((s) => s.id === "minimum") ? "alternate" : "minimum";
			if (!numeric(expression))
				return fail("Set the threshold to a non-negative safe integer.");
		}
		if (steps.some((step) => step.id === id))
			return fail(`Only one ${id} declaration is supported.`);
		steps.push({
			id,
			name,
			expression,
			range: { from, to: from + expression.length },
			nameFrom,
			references,
		});
	}
	const number = steps.find((step) => step.id === "minimum");
	if (!number || !threshold || !steps.some((s) => s.id === "total"))
		throw new Error("Missing a bike trips declaration.");
	const external =
		steps.find((s) => s.id === "stations")?.expression === 'input("Stations")';
	if (expectedExternal !== undefined && external !== expectedExternal)
		throw new Error("Keep the connected input declaration.");
	return { steps, minimum: threshold.value, threshold, external };
}

export function patchBikeSource(source: string, edit: StepEdit) {
	const { steps, threshold } = parseBikeSource(source);
	const step = steps.find((item) => item.id === edit.id);
	if (!step) throw new Error("Unknown step.");
	const name = edit.name;
	if (edit.reconnect) {
		const wire = edit.reconnect;
		if (
			step.id !== "busy" ||
			wire.argument !== "at_least" ||
			name !== step.name ||
			edit.value !== undefined
		)
			throw new Error("Unknown or conflicting input edit.");
		const producer = steps.find((s) => s.id === wire.stepId);
		const token =
			wire.literal !== undefined &&
			numeric(wire.literal) &&
			wire.stepId === undefined
				? wire.literal
				: wire.literal === undefined &&
						(producer?.id === "minimum" || producer?.id === "alternate")
					? producer.name
					: undefined;
		if (!token)
			throw new Error("Choose a number or enter a non-negative safe integer.");
		const result =
			source.slice(0, threshold.from) +
			token +
			source.slice(threshold.from + threshold.token.length);
		parseBikeSource(result);
		return result;
	}
	if (!/^[A-Za-z_]\w*$/.test(name))
		throw new Error(
			"Use a letter or underscore first, then letters, digits or underscores.",
		);
	const patches = [
		{ from: step.nameFrom, length: step.name.length, text: name },
	];
	for (const item of steps) {
		for (const ref of item.references) {
			if (ref.id === step.id)
				patches.push({ from: ref.from, length: step.name.length, text: name });
		}
	}
	if (edit.value !== undefined) {
		if (
			(step.id !== "minimum" && step.id !== "alternate") ||
			!numeric(edit.value)
		)
			throw new Error("Enter a non-negative safe integer.");
		patches.push({
			from: step.range.from,
			length: step.expression.length,
			text: edit.value,
		});
	}
	let result = source;
	for (const { from, length, text } of patches.sort((a, b) => b.from - a.from))
		result = result.slice(0, from) + text + result.slice(from + length);
	parseBikeSource(result);
	return result;
}
