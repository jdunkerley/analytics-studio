import type { StepEdit } from "@analytics-studio/sdk";
export const declarations = [
	'stations = sample("Bike trips")',
	"minimum = 200",
	'busy = stations.filter(column="Trips", at_least=minimum)',
	'total = sum(busy, column="Trips")',
];

type Role = "stations" | "minimum" | "busy" | "total";
interface Definition {
	id: Role;
	name: string;
	expression: string;
	range: { from: number; to: number };
	nameFrom: number;
	references: { id: Role; from: number }[];
}

// Each operation occurs exactly once. Roles survive renames and input moves.
export function parseBikeSource(source: string, expectedExternal?: boolean) {
	const steps: Definition[] = [];
	const names = new Set<string>();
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
			const expected = `${prefix}${input("minimum", prefix.length)})`;
			if (expression !== expected) return fail(`Expected ${expected}.`);
		} else if (expression.startsWith("sum(")) {
			id = "total";
			const expected = `sum(${input("busy", 4)}, column="Trips")`;
			if (expression !== expected) return fail(`Expected ${expected}.`);
		} else {
			id = "minimum";
			if (
				!/^\d+$/.test(expression) ||
				!Number.isSafeInteger(Number(expression))
			)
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
	if (!number || steps.length !== 4)
		throw new Error("Missing a bike trips declaration.");
	const external =
		steps.find((s) => s.id === "stations")?.expression === 'input("Stations")';
	if (expectedExternal !== undefined && external !== expectedExternal)
		throw new Error("Keep the connected input declaration.");
	return { steps, minimum: Number(number.expression), external };
}

export function patchBikeSource(source: string, edit: StepEdit) {
	const { steps } = parseBikeSource(source);
	const step = steps.find((item) => item.id === edit.id);
	if (!step) throw new Error("Unknown step.");
	const name = edit.name;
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
			step.id !== "minimum" ||
			!/^\d+$/.test(edit.value) ||
			!Number.isSafeInteger(Number(edit.value))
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
