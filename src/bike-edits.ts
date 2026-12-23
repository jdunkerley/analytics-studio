import type {
	GraphCommand,
	PortRef,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { planBikeConnection } from "./bike-connection";
import { bikeComponents, bikeOperations } from "./bike-operations";
import {
	deleteBikeSteps,
	parseBikeSource,
	patchBikeSource,
} from "./bike-source";
import { bikeSteps } from "./bike-steps";

const target = ({ nodeId, portId }: PortRef) => ({
	stepId: nodeId,
	argument: portId,
});
function output(port: PortRef) {
	if (port.portId !== "result") throw Error("Unknown output.");
	return port.nodeId;
}
function numberText(value: unknown) {
	if (typeof value !== "number" && typeof value !== "string")
		throw Error("Enter a non-negative safe integer.");
	return String(value);
}
function cardEdit(
	command: GraphCommand,
	steps: ReturnType<typeof bikeSteps>,
): GraphCommand {
	if (command.kind !== "configure") return command;
	const [value] = command.values;
	if (
		command.producer ||
		command.values.length !== 1 ||
		typeof value !== "string"
	)
		throw Error("Expected a single card input.");
	if (
		command.operationId === bikeComponents.Filter.key &&
		command.nodeId === "busy"
	) {
		const producer = steps.find((s) => s.editableValue && s.name === value);
		return {
			kind: "setInput",
			target: { nodeId: command.nodeId, portId: "at_least" },
			binding: producer
				? {
						kind: "connection",
						source: { nodeId: producer.id, portId: "result" },
					}
				: { kind: "literal", value },
		};
	}
	if (command.operationId !== bikeComponents.Number.key)
		throw Error("Expected a Number value.");
	return { kind: "setValue", nodeId: command.nodeId, value };
}
export function planBikeEdit(
	snapshot: WorkflowSnapshot,
	commands: readonly GraphCommand[],
	numeric: boolean,
) {
	let source = snapshot.source;
	const { external, steps: original } = parseBikeSource(source);
	const affected = new Set<string>();
	const removed = new Set<string>();
	const descriptions: string[] = [];
	for (const command of commands) {
		const steps = bikeSteps(parseBikeSource(source, external));
		const cmd = cardEdit(command, steps);
		const doc = { source, steps };
		function find(id: string) {
			const step = steps.find((s) => s.id === id);
			if (!step) throw Error("Unknown step.");
			affected.add(id);
			return step;
		}
		switch (cmd.kind) {
			case "create": {
				const producer = cmd.producer && output(cmd.producer);
				if (
					producer !== undefined &&
					!steps.some((step) => step.id === producer)
				)
					throw Error("Unknown connection source.");
				const op = bikeOperations(doc).find(
					(op) =>
						op.component?.key === cmd.operationId && op.producer === producer,
				);
				if (!numeric && producer && op)
					throw Error("Sum and Filter require a numeric Trips column.");
				if (!op) throw Error("Operation unavailable for this input.");
				source = op.append(cmd.name, cmd.values);
				const created = parseBikeSource(source, external).steps.find(
					(s) => s.name === cmd.name,
				);
				if (!created) throw Error("No step created.");
				affected.add(created.id);
				descriptions.push("Add " + created.name);
				break;
			}
			case "rename":
			case "setValue":
			case "setExpression": {
				const { id, name } = find(cmd.nodeId);
				source = patchBikeSource(
					source,
					cmd.kind === "rename"
						? { id, name: cmd.name }
						: cmd.kind === "setValue"
							? { id, name, value: numberText(cmd.value) }
							: { id, name, expression: cmd.expression },
				);
				descriptions.push(
					cmd.kind === "rename"
						? "Rename " + name + " → " + cmd.name
						: "Edit " + name,
				);
				break;
			}
			case "setInput": {
				const { id, name } = find(cmd.target.nodeId);
				const binding = cmd.binding;
				if (binding.kind === "connection") {
					const plan = planBikeConnection(doc, {
						producer: output(binding.source),
						to: target(cmd.target),
					});
					source = plan.source;
					descriptions.push(plan.description);
				} else if (binding.kind === "literal") {
					source = patchBikeSource(source, {
						id,
						name,
						reconnect: {
							argument: cmd.target.portId,
							literal: numberText(binding.value),
						},
					});
					descriptions.push("Set " + name + "." + cmd.target.portId);
				} else throw Error("This input requires a value or connection.");
				break;
			}
			case "swapInputs": {
				const first = find(cmd.first.nodeId);
				find(cmd.second.nodeId);
				const producer = first.bindings.find(
					(b) => b.argument === cmd.first.portId,
				)?.stepId;
				if (!producer) throw Error("Choose two connected inputs.");
				const plan = planBikeConnection(doc, {
					producer,
					from: target(cmd.first),
					to: target(cmd.second),
				});
				source = plan.source;
				descriptions.push(plan.description);
				break;
			}
			case "insert": {
				const { id, name } = find(cmd.target.nodeId);
				if (!numeric)
					throw Error("Sum and Filter require a numeric Trips column.");
				const [value] = cmd.values;
				if (
					cmd.operationId !== bikeComponents.Filter.key ||
					cmd.values.length !== 1 ||
					value === undefined
				)
					throw Error("Choose a filter and one threshold.");
				source = patchBikeSource(source, {
					id,
					name,
					stream: { kind: "insert", argument: cmd.target.portId, value },
				});
				affected.add("busy");
				descriptions.push("Insert filter before " + name);
				break;
			}
			case "delete": {
				const ids = new Set(cmd.nodeIds);
				for (const id of ids) {
					descriptions.push("Delete " + find(id).name);
					removed.add(id);
				}
				source = deleteBikeSteps(source, ids);
				break;
			}
			case "bypass": {
				if (cmd.nodeIds.length !== 1 || cmd.nodeIds[0] !== "busy")
					throw Error("Only the filter can be bypassed.");
				const { id, name } = find("busy");
				source = patchBikeSource(source, {
					id,
					name,
					stream: { kind: "remove", replacement: "stations" },
				});
				removed.add(id);
				descriptions.push("Bypass " + name);
				break;
			}
			default:
				throw Error("This operation is unavailable in Bike.");
		}
	}
	// Only the final declaration set is published. Detect name transfers
	// before execution, including a new declaration taking a released name.
	const final = parseBikeSource(source, external).steps;
	// Parser ranges omit trailing spaces. Compare the declaration lines,
	// ignoring absolute offsets. A deleted and rebuilt filter can also
	// move past comments or blank lines while keeping identical text.
	function line(text: string, start: number) {
		return text.slice(start).split(/[\r\n]/, 1)[0];
	}
	function location(text: string, start: number) {
		const preceding = text.slice(0, start).split(/\r\n|\r|\n/).length;
		const ending = text.slice(start).match(/\r\n|\r|\n/)?.[0] ?? "";
		return preceding + ":" + ending;
	}
	const changed = new Set<string>();
	for (const step of final) {
		if (original.some((old) => old.name === step.name && old.id !== step.id))
			throw Error("Confirm reused names in Code before applying this edit.");
		const old = original.find((item) => item.id === step.id);
		if (
			!old ||
			(removed.has(step.id) &&
				location(snapshot.source, old.lineStart) !==
					location(source, step.lineStart)) ||
			line(snapshot.source, old.lineStart) !== line(source, step.lineStart)
		)
			changed.add(step.id);
	}
	for (const old of original)
		if (!final.some((step) => step.id === old.id)) changed.add(old.id);
	// Keep the initiating card first, then include indirect rewrites.
	for (const id of changed) affected.add(id);
	return {
		source,
		affected: [...affected].filter((id) => changed.has(id)),
		description: descriptions.join(" · "),
	};
}
