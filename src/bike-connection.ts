import type { WorkflowSnapshot } from "@analytics-studio/sdk";
import { parseBikeSource } from "./bike-source";
import type { BikePlanDocument } from "./bike-steps";

interface Input {
	readonly stepId: string;
	readonly argument: string;
}
interface BikeConnection {
	readonly producer: string;
	/** The input that gives up this producer, in a swap. */
	readonly from?: Input;
	readonly to: Input;
}

// For a missing Filter, bring its source ahead of it and its consumers.
// For a missing Sum, move terminal Sums after their producers in slot order.
// Move inline comments
// with their declarations and leave standalone comments and newlines in place.
function repairMissingTable(
	source: string,
	target: string,
	producer: string,
	patch: { start: number; token: string; text: string },
) {
	const { steps } = parseBikeSource(source);
	const group = steps.slice(
		steps.findIndex((s) => s.id === target),
		steps.findIndex((s) => s.id === producer) + 1,
	);
	const lines = group.map((step) => {
		const start = step.lineStart;
		const line = source.slice(start).split(/[\r\n]/, 1)[0] ?? "";
		const at = patch.start - start;
		const text =
			step.id === target
				? line.slice(0, at) + patch.text + line.slice(at + patch.token.length)
				: line;
		return {
			start,
			end: start + line.length,
			text,
			defer:
				target === "busy"
					? step.id !== producer
					: step.id === "total" || step.id === "secondTotal",
		};
	});
	const ordered = [...lines].sort((a, b) => Number(a.defer) - Number(b.defer));
	for (const [i, line] of [...lines.entries()].reverse()) {
		const next = ordered[i];
		if (next)
			source = source.slice(0, line.start) + next.text + source.slice(line.end);
	}
	return source;
}

export function planBikeConnection(
	{ steps, source }: WorkflowSnapshot | BikePlanDocument,
	{ producer, from, to }: BikeConnection,
) {
	function input(target: Input) {
		const step = steps.find((s) => s.id === target.stepId);
		const binding = step?.bindings?.find((b) => b.argument === target.argument);
		if (!step?.range || !binding || binding.offset === undefined)
			throw Error("Input unavailable.");
		const token =
			binding.literal ?? steps.find((s) => s.id === binding.stepId)?.name;
		const start = step.range.from + binding.offset;
		if (!token || source.slice(start, start + token.length) !== token)
			throw Error("Input changed. Try again.");
		return { step, binding, token, start };
	}
	const target = input(to);
	const previous = from && input(from);
	if (previous && previous.binding.stepId !== producer)
		throw Error("Connection changed. Try again.");
	function replace(slot: ReturnType<typeof input>, id: string | undefined) {
		const next = steps.find((s) => s.id === id);
		if (!next && id !== undefined) throw Error("Unknown connection source.");
		if (!next)
			throw Error("Moving this wire would leave a required input empty.");
		const { step, binding, token, start } = slot;
		const depends = (node: typeof step): boolean =>
			node.id === step.id ||
			!!node.bindings?.some((b) => {
				const parent = steps.find((s) => s.id === b.stepId);
				return !!parent && depends(parent);
			});
		if (depends(next)) throw Error("This connection would create a cycle.");
		if (next.result.kind !== binding.kind)
			throw Error(
				binding.kind === "table"
					? "Choose a table for this input."
					: "Choose a number for this input.",
			);
		if (next.id === binding.stepId)
			throw Error("This input is already connected.");
		const forward =
			steps.findIndex((s) => s.id === next.id) >=
			steps.findIndex((s) => s.id === step.id);
		if (
			forward &&
			(previous ||
				binding.literal !== "missing()" ||
				(step.id !== "total" &&
					step.id !== "secondTotal" &&
					!(step.id === "busy" && next.id === "stations")))
		)
			throw Error("Out of scope. Define the source before this step.");
		if (binding.kind === "scalar" && !next.editableValue)
			throw Error("Use a number declaration for this threshold.");
		return {
			start,
			token,
			forward,
			text: next.name,
			description: `${step.name}.${binding.argument}: ${token} → ${next.name}`,
		};
	}
	const first = replace(target, producer);
	const patches = [first];
	// Moving a used output swaps inputs. Check both directions before applying either.
	if (previous) patches.push(replace(previous, target.binding.stepId));
	const description = patches.map((p) => p.description).join(" · ");
	if (first.forward)
		source = repairMissingTable(source, target.step.id, producer, first);
	else
		for (const { start, token, text } of patches.sort(
			(a, b) => b.start - a.start,
		))
			source =
				source.slice(0, start) + text + source.slice(start + token.length);
	parseBikeSource(source);
	return { source, description };
}
