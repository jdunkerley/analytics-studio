import type { Step, WorkflowSnapshot } from "@analytics-studio/sdk";

export function tone(step: Step) {
	return step.result.kind === "table"
		? step.bindings?.length
			? "table"
			: "source"
		: step.editableValue
			? "number"
			: "sum";
}

export function tokens(text: string) {
	return Array.from(
		text.matchAll(/"(?:\\[\s\S]|[^"\\])*"|\w+|[\s\S]/g),
		(match) => {
			const token = match[0],
				from = match.index;
			const next = text[from + token.length];
			const style = token.startsWith('"')
				? "string"
				: next === "("
					? "function"
					: next === "="
						? "argument"
						: /^\d/.test(token)
							? "number"
							: undefined;
			return { token, from, style };
		},
	);
}

export function reference(
	step: Step,
	steps: readonly Step[],
	part: ReturnType<typeof tokens>[number],
) {
	const producerId = step.bindings?.find((b) => b.offset === part.from)?.stepId;
	if (producerId !== undefined) return steps.find((s) => s.id === producerId);
	if (!step.range && !step.bindings?.length && !part.style)
		return steps.find((s) => s.name === part.token);
}
export function highlights({ source, steps }: WorkflowSnapshot) {
	const marks: { from: number; to: number; style: string; tone?: string }[] =
		[];
	for (const step of steps) {
		// The read-only example has plain assignments without editor ranges.
		const prefix = step.name + " = ";
		const assignment = step.range
			? -1
			: source.indexOf(prefix + step.expression);
		if (!step.range && assignment < 0) continue;
		const from = step.range?.from ?? assignment + prefix.length;
		const before = source.slice(
			Math.max(
				source.lastIndexOf("\n", from - 1),
				source.lastIndexOf("\r", from - 1),
			) + 1,
			from,
		);
		const name = before.search(/\S/);
		if (name >= 0 && before.startsWith(step.name, name)) {
			const start = from - before.length + name;
			marks.push({
				from: start,
				to: start + step.name.length,
				style: "identifier",
				tone: tone(step),
			});
		}
		for (const part of tokens(step.expression)) {
			const producer = reference(step, steps, part);
			const style = producer ? "reference" : part.style;
			if (!style) continue;
			const start = from + part.from;
			marks.push({
				from: start,
				to: start + part.token.length,
				style,
				tone: tone(producer ?? step),
			});
		}
	}
	return marks.sort((a, b) => a.from - b.from);
}
