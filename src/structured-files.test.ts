import type { SessionFiles, StudioSession } from "@analytics-studio/sdk";
import { expect, it } from "vitest";
import { openStructured } from "./structured-files";
import { written } from "./test/saved-projects";

const files = (session: StudioSession) => session.files as SessionFiles;
async function add(session: StudioSession, name: string) {
	const { graphId, revision } = session.read().graph;
	const result = await session.commit({
		graphId,
		baseRevision: revision,
		commands: [{ kind: "create", operationId: "table", name, values: [] }],
	});
	expect(result.status).toBe("committed");
}
const names = (session: StudioSession) =>
	session.read().graph.nodes.map((n) => n.name);

it("keeps the storage key and file name of saved graphs, and has no data to choose", async () => {
	const structured = files(await openStructured());
	expect(structured).toMatchObject({
		storageKey: "studio.structured",
		fileName: "workflow.graph.json",
	});
	expect(structured.dataLabel).toBeUndefined();
	expect(structured.csv ?? structured.paste).toBeUndefined();
});
it("starts empty, as a graph of its own", async () => {
	const [first, second] = [await openStructured(), await openStructured()];
	expect(names(first)).toEqual([]);
	expect(first.read().graph.graphId).not.toBe(second.read().graph.graphId);
});
it("writes the confirmed graph, and opens it with a history of its own", async () => {
	const session = await openStructured();
	await add(session, "sales");
	const project = files(session).prepare(files(session).serialize());
	expect(project.missingInput).toBeUndefined();
	const opened = await project.open();
	expect(opened.read().graph).toEqual(session.read().graph);
	expect(opened.read().history).toMatchObject({ position: 0, canUndo: false });
	// The file can be saved again, and what it opened no longer follows the first graph.
	await add(opened, "costs");
	expect(files(opened).serialize()).toContain("costs");
	expect(names(session)).toEqual(["sales"]);
});
it("refuses any other file before it replaces anything", async () => {
	const { prepare } = files(await openStructured());
	const graph = JSON.parse(written.structuredSaved);
	for (const text of [
		"",
		"{",
		"{}",
		"null",
		written.bikeSaved,
		JSON.stringify({ ...graph, items: [null] }),
		JSON.stringify({ ...graph, format: "structured-2" }),
		JSON.stringify({ ...graph, next: 1 }),
	])
		expect(() => prepare(text)).toThrow(
			"Invalid graph file. Your graph is unchanged.",
		);
});
