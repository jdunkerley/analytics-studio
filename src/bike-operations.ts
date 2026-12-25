import type {
	ComponentContext,
	ComponentDescriptor,
	SourceCompletion,
	SourceSelection,
	Step,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { parseBikeSource } from "./bike-source";
import type { BikePlanDocument } from "./bike-steps";

export const bikeComponents = {
	"Bike trips": {
		key: "bike.trips",
		category: "Sources",
		aliases: ["sample", "stations"],
		result: "Table of stations and trips",
	},
	Number: {
		key: "bike.number",
		category: "Sources",
		aliases: ["constant", "literal", "threshold"],
		result: "Whole number",
	},
	Filter: {
		key: "bike.filter",
		category: "Transform",
		aliases: ["where", "select rows", "threshold"],
		result: "Table of rows at or above the minimum",
	},
	Sum: {
		key: "bike.sum",
		category: "Aggregate",
		aliases: ["total", "add"],
		result: "Number · column total",
	},
};

/** A step that can be added now. */
interface BikeOperation
	extends Pick<
		ComponentDescriptor,
		"label" | "name" | "arguments" | "defaults"
	> {
	readonly component: (typeof bikeComponents)[keyof typeof bikeComponents];
	/** The step that it extends. */
	readonly producer?: string;
	/** The source with its declaration. Throws if a name or a value does not fit. */
	append(name: string, values: readonly string[]): string;
}

export const bikeNumberArgument = {
	label: "Value",
	choices: [],
	literal: true,
	widget: "integer" as const,
};
export function thresholdArgument(choices: string[]) {
	return {
		label: "at_least",
		feeds: choices,
		widget: "integer" as const,
		choices,
		literal: true,
	};
}
export function bikeOperations({
	source,
	steps,
}: WorkflowSnapshot | BikePlanDocument): BikeOperation[] {
	const ops: BikeOperation[] = [];
	const table = steps.find((s) => s.id === "stations");
	const filter = steps.find((s) => s.id === "busy");
	const numbers = steps.filter((s) => s.editableValue);
	function offer(
		label: keyof typeof bikeComponents,
		base: string,
		args: BikeOperation["arguments"],
		expression: (values: readonly string[]) => string,
		producer?: string,
	) {
		let name = base;
		for (let i = 2; steps.some((s) => s.name === name); i++) name = base + i;
		function validate(next: string, values: readonly string[]) {
			if (steps.some((s) => s.name === next))
				return "Choose a unique step name.";
			if (!/^[A-Za-z_]\w*$/.test(next))
				return "Start the name with a letter or underscore and use only letters, digits and underscores.";
			if (
				values.length !== args.length ||
				!args.every(
					(arg, i) =>
						arg.choices.includes(values[i] ?? "") ||
						(arg.literal &&
							/^\d+$/.test(values[i] ?? "") &&
							Number.isSafeInteger(Number(values[i]))),
				)
			)
				return "Choose a listed value or enter a non-negative safe integer.";
		}
		ops.push({
			component: bikeComponents[label],
			defaults: args.map((a) => a.choices[0] ?? "200"),
			label,
			name,
			producer,
			arguments: args,
			append(next, values) {
				const error = validate(next, values);
				if (error) throw new Error(error);
				const parsed = parseBikeSource(source);
				const line = next + " = " + expression(values);
				// Numbers must precede a replacement filter, which must itself
				// precede the Sum it can repair. Preserve existing number slot order.
				const before = parsed.steps.find((s) => {
					if (s.missingTable === undefined) return false;
					if (label === "Bike trips") return true;
					if (label !== "Number" && label !== "Filter") return false;
					if (label === "Filter" && s.lineStart <= (table?.range?.from ?? -1))
						return false;
					return numbers.every((n) => (n.range?.from ?? 0) < s.lineStart);
				});
				const result = before
					? source.slice(0, before.lineStart) +
						line +
						(source.match(/\r\n?|\n/)?.[0] ?? "\n") +
						source.slice(before.lineStart)
					: source +
						(source && !/[\r\n]$/.test(source)
							? (source.match(/\r\n?|\n/)?.[0] ?? "\n")
							: "") +
						line;
				parseBikeSource(result);
				return result;
			},
		});
	}
	if (!table)
		offer("Bike trips", "stations", [], () =>
			parseBikeSource(source).external
				? 'input("Stations")'
				: 'sample("Bike trips")',
		);
	if (!filter && numbers.length < 2)
		offer(
			"Number",
			numbers.length ? "higher" : "minimum",
			[bikeNumberArgument],
			(v) => String(v[0]),
		);
	const column = { label: "Column", choices: ["Trips"] };
	if (table && !filter)
		offer(
			"Filter",
			"busy",
			[column, thresholdArgument(numbers.map((s) => s.name))],
			(v) =>
				table.name + '.filter(column="' + v[0] + '", at_least=' + v[1] + ")",
			table.id,
		);
	if (
		steps.filter((s) => s.id === "total" || s.id === "secondTotal").length < 2
	) {
		for (const parent of [filter, table]) {
			if (!parent) continue;
			offer(
				"Sum",
				steps.some((s) => s.id === "total") ? "otherTotal" : "total",
				[column],
				(v) => "sum(" + parent.name + ', column="' + v[0] + '")',
				parent.id,
			);
		}
	}
	return ops;
}

/** What can be added to the end of Code. Inside an expression, only what extends its step. */
export function bikeCompletions(
	document: WorkflowSnapshot | BikePlanDocument,
	{ from, to }: SourceSelection,
	numeric: boolean,
): SourceCompletion[] {
	const { source, steps } = document;
	const inside = steps.find(
		({ range }) => range && from >= range.from && to <= range.to,
	);
	return bikeOperations(document).flatMap((op) => {
		const producer = steps.find((s) => s.id === op.producer);
		if (producer && !numeric) return [];
		if (inside && inside !== producer) return [];
		const next = op.append(op.name, op.defaults);
		// A step can also have to come before one that waits for it.
		if (!next.startsWith(source)) return [];
		return {
			label: op.label + (producer ? " · from " + producer.name : ""),
			append: next.slice(source.length),
		};
	});
}

/** A filter fits on the wire of a sum of all stations, unless there is one already. Any
 * number has to be declared before it. */
export function takesFilter(
	steps: readonly Pick<Step, "id" | "bindings">[],
	stepId: string,
	argument: string,
) {
	const later = steps.slice(steps.findIndex((s) => s.id === stepId) + 1);
	return (
		(stepId === "total" || stepId === "secondTotal") &&
		!steps.some((s) => s.id === "busy") &&
		!later.some((s) => s.id === "minimum" || s.id === "alternate") &&
		!!steps
			.find((s) => s.id === stepId)
			?.bindings?.some(
				(b) => b.argument === argument && b.stepId === "stations",
			)
	);
}
export function describeBikeComponents(
	snapshot: WorkflowSnapshot,
	context: ComponentContext,
	numeric: boolean,
): ComponentDescriptor[] {
	if (context.kind === "insert") {
		const { nodeId, portId } = context.target;
		if (!numeric || !takesFilter(snapshot.steps, nodeId, portId)) return [];
		return [
			{
				...bikeComponents.Filter,
				label: "Insert filter",
				name: "",
				arguments: [{ label: "Minimum trips", literal: true, choices: [] }],
				defaults: ["200"],
			},
		];
	}
	// The canvas picker lists every step that fits somewhere, and the card it extends.
	const matches = (producer?: string) =>
		context.kind === "source" || producer === context.producer.nodeId;
	return bikeOperations(snapshot).flatMap(({ producer, ...op }) =>
		matches(producer) && (numeric || !producer)
			? [
					{
						...op.component,
						...(producer && {
							producer: { nodeId: producer, portId: "result" },
						}),
						label: op.label,
						name: op.name,
						arguments: op.arguments,
						defaults: op.defaults,
					},
				]
			: [],
	);
}
