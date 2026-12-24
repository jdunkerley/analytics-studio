import {
	createStudioSession,
	StructuredGraph,
	sourceSession,
	structuredSession,
} from "@analytics-studio/sdk";
import { onTestFinished, vi } from "vitest";
import { bikeEngine } from "./bike-fixture";
import { ensoDouble } from "./enso-double";

/** Enso over its test double, with consent to run code. */
export async function openEnso() {
	vi.resetModules();
	vi.stubEnv("STUDIO_LOCAL", "1");
	const server = ensoDouble({
		source: "trips = table\nrest = trips.drop 2",
	});
	vi.stubGlobal("fetch", server.fetch);
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
	const { providers } = await import("@/projects");
	const { openEnsoSession } = await import("@/enso-session");
	if (!providers.enso) throw Error("Missing local provider");
	const core = await openEnsoSession(providers.enso);
	const session = createStudioSession(core);
	onTestFinished(async () => {
		session.close();
		await server.stop();
		confirm.mockRestore();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
	return { core, session, server, confirm };
}
/** Bike with its planner and no DuckDB. */
export function openBike(source?: string) {
	const { engine, hold } = bikeEngine(source);
	const core = sourceSession(engine);
	return { core, session: createStudioSession(core), engine, hold };
}
/** Two tables and a number. */
export async function openStructured() {
	const graph = StructuredGraph.create("structured");
	const core = structuredSession(graph);
	const session = createStudioSession(core);
	for (const [baseRevision, [operationId, name, values]] of (
		[
			["table", "table", []],
			["table", "other", []],
			["number", "limit", ["1"]],
		] as const
	).entries())
		await session.commit({
			graphId: "structured",
			baseRevision,
			commands: [{ kind: "create", operationId, name, values }],
		});
	return { core, session };
}
