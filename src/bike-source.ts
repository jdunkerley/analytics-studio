import type { InputSource } from "@analytics-studio/sdk";

/** A change to one declaration. Only one kind at a time. */
export interface BikeStepEdit {
	readonly id: string;
	readonly name: string;
	/** Digits in place of a number. */
	readonly value?: string;
	/** The whole expression. */
	readonly expression?: string;
	/** Put a filter before an input, or take one away. */
	readonly stream?:
		| {
				readonly kind: "insert";
				readonly argument: string;
				readonly value: string;
		  }
		| { readonly kind: "remove"; readonly replacement: string };
	/** Another threshold for the filter. */
	readonly reconnect?: { readonly argument: string } & InputSource;
}
export const declarations = [
	'stations = sample("Bike trips")',
	"minimum = 200",
	'busy = stations.filter(column="Trips", at_least=minimum)',
	'total = sum(busy, column="Trips")',
];

type Role =
	"stations" | "minimum" | "alternate" | "busy" | "total" | "secondTotal";
function numeric(text: string) {
	return /^\d+$/.test(text) && Number.isSafeInteger(Number(text));
}
interface Definition {
	missingTable?: number;
	id: Role;
	name: string;
	expression: string;
	range: { from: number; to: number };
	lineStart: number;
	nameFrom: number;
	references: { id: Role; from: number }[];
}

function externalLine(line: string) {
	return line.split("#", 1)[0]?.trim() === "@bike:external";
}

// The two numeric slots follow declaration order. Reusing names needs confirmation.
export function parseBikeSource(source: string, expectedExternal?: boolean) {
	const steps: Definition[] = [];
	const names = new Set<string>();
	let threshold:
		| { from: number; token: string; stepId?: Role; value: number }
		| undefined;
	let externalDirective = false;
	let offset = 0;
	for (const [i, line] of source.split(/\r?\n|\r/).entries()) {
		const start = offset;
		offset += line.length;
		offset += source.startsWith("\r\n", offset) ? 2 : 1;
		const code = line.split("#", 1)[0]?.trimEnd();
		if (!code?.trim()) continue;
		if (externalLine(code)) {
			externalDirective = true;
			continue;
		}
		const fail = (message: string): never => {
			throw new Error(`Line ${i + 1} — ${message}`);
		};
		const match =
			/^(\s*)([A-Za-z_]\w*)((?::alternate|:secondTotal)?\s*=\s*)(.*)$/.exec(
				code,
			);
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
		let missingTable: number | undefined;
		const pinned = equals.split("=")[0]?.trim();
		if (
			expression === 'sample("Bike trips")' ||
			expression === 'input("Stations")'
		)
			id = "stations";
		else if (expression.includes(".filter(")) {
			id = "busy";
			if (expression.startsWith("missing().")) missingTable = from;
			const receiver =
				missingTable !== undefined ? "missing()" : input("stations", 0);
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
			id =
				pinned === ":secondTotal" || steps.some((s) => s.id === "total")
					? "secondTotal"
					: "total";
			const producer = steps.find(
				(s) =>
					(s.id === "busy" || s.id === "stations") &&
					expression === `sum(${s.name}, column="Trips")`,
			);
			if (expression === 'sum(missing(), column="Trips")')
				missingTable = from + 4;
			else if (!producer)
				return fail("Sum requires an earlier table and the Trips column.");
			else input(producer.id, 4);
		} else {
			if (threshold) return fail("Define numbers before the filter.");
			if (
				steps.filter((s) => s.id === "minimum" || s.id === "alternate")
					.length === 2
			)
				return fail("Only two numbers are supported.");
			id =
				pinned === ":alternate" || steps.some((s) => s.id === "minimum")
					? "alternate"
					: "minimum";
			if (!numeric(expression))
				return fail("Set the threshold to a non-negative safe integer.");
		}
		if (pinned && pinned !== ":" + id) return fail("Invalid slot annotation.");
		if (steps.some((step) => step.id === id))
			return fail(`Only one ${id} declaration is supported.`);
		steps.push({
			...(missingTable === undefined ? {} : { missingTable }),
			id,
			name,
			expression,
			range: { from, to: from + expression.length },
			lineStart: start,
			nameFrom,
			references,
		});
	}
	const external =
		(!steps.some((s) => s.id === "stations") && externalDirective) ||
		steps.find((s) => s.id === "stations")?.expression === 'input("Stations")';
	if (expectedExternal !== undefined && external !== expectedExternal)
		throw new Error("Keep the connected input declaration.");
	return {
		steps,
		minimum: steps.some((s) => s.id === "busy" && s.missingTable !== undefined)
			? undefined
			: threshold?.value,
		threshold,
		externalDirective,
		external,
	};
}

export function patchBikeSource(source: string, edit: BikeStepEdit) {
	const { steps, threshold, external } = parseBikeSource(source);
	const step = steps.find((item) => item.id === edit.id);
	if (!step) throw new Error("Unknown step.");
	const name = edit.name;
	if (edit.expression !== undefined) {
		const text = edit.expression;
		if (
			edit.stream ||
			edit.reconnect ||
			edit.value !== undefined ||
			name !== step.name ||
			/[\r\n#]/.test(text)
		)
			throw new Error("Enter one expression without comments.");
		const result =
			source.slice(0, step.range.from) + text + source.slice(step.range.to);
		const parsed = parseBikeSource(result, external);
		if (parsed.steps.some((next, i) => next.id !== steps[i]?.id))
			throw new Error("Keep the same operation or edit the workflow in Code.");
		return result;
	}
	if (edit.stream) {
		const action = edit.stream;
		const table = steps.find((s) => s.id === "stations");
		if (
			!table ||
			name !== step.name ||
			edit.value !== undefined ||
			edit.reconnect
		)
			throw new Error("Conflicting stream edit.");
		let result = source;
		if (action.kind === "insert") {
			const ref = step.references[0];
			if (
				threshold ||
				action.argument !== "table" ||
				(step.id !== "total" && step.id !== "secondTotal") ||
				ref?.id !== "stations" ||
				!numeric(action.value)
			)
				throw new Error(
					"Choose a direct table input and a non-negative safe integer.",
				);
			let label = "busy";
			for (let n = 2; steps.some((s) => s.name === label); n++)
				label = "busy" + n;
			const start = step.lineStart;
			const newline = source.match(/\r\n?|\n/)?.[0] ?? "\n";
			result =
				source.slice(0, start) +
				label +
				" = " +
				table.name +
				'.filter(column="Trips", at_least=' +
				action.value +
				")" +
				newline +
				source.slice(start, ref.from) +
				label +
				source.slice(ref.from + table.name.length);
		} else {
			if (
				action.kind !== "remove" ||
				step.id !== "busy" ||
				!step.references.some((ref) => ref.id === table.id) ||
				action.replacement !== table.id
			)
				throw new Error("No compatible replacement.");
			for (const consumer of [...steps].reverse()) {
				const ref = consumer.references.find((r) => r.id === step.id);
				if (ref)
					result =
						result.slice(0, ref.from) +
						table.name +
						result.slice(ref.from + step.name.length);
			}
			result = removeLine(result, step);
		}
		parseBikeSource(result);
		return result;
	}
	if (edit.reconnect) {
		const wire = edit.reconnect;
		if (
			!threshold ||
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

function removeLine(result: string, step: Definition) {
	// Keep any trailing comment, otherwise remove the entire declaration line.
	const start = step.lineStart;
	const tail = result.slice(step.range.to);
	const lineEnd = /^[^\S\r\n]*(?:\r\n?|\n|$)/.exec(tail);
	if (lineEnd) {
		const head = result.slice(0, start);
		const rest = tail.slice(lineEnd[0].length);
		// Adjacent CR and LF would parse as one newline. Keep the blank
		// line and both original terminators by separating them with a space.
		const spacer = head.endsWith("\r") && rest.startsWith("\n") ? " " : "";
		result = head + spacer + rest;
	} else
		result = result.slice(0, step.nameFrom) + tail.replace(/^[^\S\r\n]*/, "");
	return result;
}

export function deleteBikeSteps(source: string, ids: ReadonlySet<string>) {
	const { steps, external, externalDirective } = parseBikeSource(source);
	// Walk backwards so earlier offsets remain valid. Keep the other numeric
	// or aggregate slot stable when its first sibling disappears.
	for (const step of [...steps].reverse()) {
		if (ids.has(step.id)) {
			source = removeLine(source, step);

			continue;
		}
		for (const ref of [...step.references].reverse()) {
			if (!ids.has(ref.id)) continue;
			const producer = steps.find((s) => s.id === ref.id);
			if (!producer) throw Error("Unknown step.");
			const replacement =
				ref.id === "minimum" || ref.id === "alternate" ? "200" : "missing()";
			source =
				source.slice(0, ref.from) +
				replacement +
				source.slice(ref.from + producer.name.length);
		}
		if (
			(step.id === "alternate" && ids.has("minimum")) ||
			(step.id === "secondTotal" && ids.has("total"))
		) {
			const end = step.nameFrom + step.name.length;
			const marker = ":" + step.id;
			if (!source.slice(end).startsWith(marker))
				source = source.slice(0, end) + marker + source.slice(end);
		}
	}
	// An inactive directive must not switch a sample to an imported dataset.
	if (ids.has("stations") && !external && externalDirective)
		source = source.replace(/[^\r\n]+/g, (line) =>
			externalLine(line) ? "# " + line : line,
		);
	if (ids.has("stations") && external && !externalDirective)
		source =
			"@bike:external" + (source.match(/\r\n?|\n/)?.[0] ?? "\n") + source;
	return source;
}
