import type { SessionFiles, StudioSession } from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { bikeFiles, type OpenBike } from "./bike-files";
import { openProject } from "./features/workflow/open-project";
import { openStructured } from "./structured-files";
import { openBike } from "./test/real-sessions";
import { written } from "./test/saved-projects";

beforeEach(() => onTestFinished(() => localStorage.clear()));
/** Bike with its real files and no DuckDB. */
const startBike: OpenBike = async (
	table = bikeInput(),
	source,
	external = false,
) => {
	const { session } = openBike(source);
	const code = () => session.read().document?.source ?? "";
	return Object.assign(session, {
		files: bikeFiles(code, { table, external }, vi.fn(startBike)),
	});
};
const files = (session: StudioSession) => session.files as SessionFiles;
/** Every card with what feeds its inputs, by name. */
const wires = ({ graph }: ReturnType<StudioSession["read"]>) =>
	graph.nodes.map((node) => [
		node.name,
		...node.inputs.map(({ binding }) =>
			binding.kind === "connection"
				? graph.nodes.find((n) => n.id === binding.source.nodeId)?.name
				: binding.kind === "literal"
					? binding.value
					: binding.kind,
		),
	]);
const structured = [
	["number", 0],
	["filter", "missing", "number"],
	["join", "filter", "unbound"],
	['Café "sales"  2026'],
	["filter2", "join", 1.5],
];
const { signal } = new AbortController();

it("opens a Structured graph that the browser kept from before", async () => {
	localStorage.setItem("studio.structured", written.structuredSaved);
	const { session, recovery } = await openProject(
		{ label: "Structured", open: openStructured },
		signal,
	);
	expect(recovery).toBeUndefined();
	expect(session.read().graph).toMatchObject({
		graphId: "3391946148-639949266-1715076591-2699177144",
		revision: 10,
	});
	expect(wires(session.read()).sort()).toEqual([...structured].sort());
	expect(files(session).serialize()).toBe(written.structuredSaved);
});
it("opens a Structured graph that was exported before", async () => {
	const { prepare } = files(await openStructured());
	const session = await prepare(written.structuredExport).open();
	expect(wires(session.read()).sort()).toEqual([...structured].sort());
	expect(files(session).serialize()).toBe(written.structuredExport);
});
it("opens a Bike project that the browser kept from before", async () => {
	localStorage.setItem("studio.current", written.bikeSaved);
	const { session, recovery } = await openProject(
		{ label: "Bike", open: () => startBike() },
		signal,
	);
	expect(recovery).toBeUndefined();
	expect(session.read().document?.source).toContain("minimum = 160");
	expect(files(session).serialize()).toBe(written.bikeSaved);
});
it("asks for the rows that a saved Bike project from before leaves out", async () => {
	localStorage.setItem("studio.current", written.bikeExternalSaved);
	const { recovery } = await openProject(
		{ label: "Bike", open: () => startBike() },
		signal,
	);
	expect(recovery?.project?.missingInput).toBe("Stations");
	const session = await recovery?.project?.open('[["North",410]]');
	expect(session?.read().document?.source).toContain('input("Stations")');
});
it.each([
	["bikeExport", "bikeSaved"],
	["bikeExportData", "bikeSaved"],
	["bikeExternalExportData", "bikeExternalSaved"],
	["bikePastedExportData", "bikeExternalSaved"],
	["bikeLiteralSaved", "bikeLiteralSaved"],
	["bikeMissingSaved", "bikeMissingSaved"],
] as const)(
	"opens %s from before, and saves it as before",
	async (from, to) => {
		const { prepare } = files(await startBike());
		const session = await prepare(written[from]).open();
		expect(files(session).serialize()).toBe(written[to]);
	},
);
it.each([
	"bikeExportData",
	"bikeExternalExportData",
	"bikePastedExportData",
	"bikeMissingExportData",
] as const)("exports %s with its rows as before", async (name) => {
	const { prepare } = files(await startBike());
	const session = await prepare(written[name]).open();
	expect(files(session).serialize({ includeData: true })).toBe(written[name]);
});
it("has a file of every version that an earlier Bike could write", () => {
	const versions = Object.entries(written)
		.filter(([name]) => name.startsWith("bike"))
		.map(([, text]) => JSON.parse(text).version);
	expect([...new Set(versions)].sort()).toEqual([1, 2, 3, 4, 5, 6]);
});
