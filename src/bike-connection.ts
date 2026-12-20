import type {
	Connection,
	ConnectionTarget,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { parseBikeSource } from "./bike-source";
import type { BikePlanDocument } from "./bike-steps";

export function planBikeConnection(
	{ steps, source }: WorkflowSnapshot | BikePlanDocument,
	{ producer, from, to }: Connection,
) {
	function input(target: ConnectionTarget) {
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
		if (
			steps.findIndex((s) => s.id === next.id) >=
			steps.findIndex((s) => s.id === step.id)
		)
			throw Error("Out of scope. Define the source before this step.");
		if (binding.kind === "scalar" && !next.editableValue)
			throw Error("Use a number declaration for this threshold.");
		return {
			start,
			token,
			text: next.name,
			description: `${step.name}.${binding.argument}: ${token} → ${next.name}`,
		};
	}
	const patches = [replace(target, producer)];
	// Moving a used output swaps inputs. Check both directions before applying either.
	if (previous) patches.push(replace(previous, target.binding.stepId));
	const description = patches.map((p) => p.description).join(" · ");
	for (const { start, token, text } of patches.sort(
		(a, b) => b.start - a.start,
	))
		source = source.slice(0, start) + text + source.slice(start + token.length);
	parseBikeSource(source);
	return { source, description };
}
