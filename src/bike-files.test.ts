import type { StudioSession } from "@analytics-studio/sdk";
import { bikeInput } from "@analytics-studio/sdk/example";
import { expect, it, vi } from "vitest";
import { bikeFiles, type OpenBike } from "./bike-files";
import { openBike } from "./test/real-sessions";

const source = 'stations = sample("Bike trips")';
/** The files of a project, and what each session was asked to open with. */
function files(text = source, external = false) {
	const { session, core, engine } = openBike(text);
	const open = vi.fn<OpenBike>(async () => session);
	return {
		session,
		core,
		engine,
		open,
		files: bikeFiles(core, { table: bikeInput(), external }, open),
	};
}
it("keeps the storage key and file name of saved Bike projects", () => {
	const { files: bike } = files();
	expect(bike.storageKey).toBe("studio.current");
	expect(bike.fileName).toBe("workflow.json");
	expect(bike.dataLabel).toBe("Bike trips · 4 rows");
	expect(bike.dataNote).toBe(
		"Workflow only keeps code, including literals and comments. External rows must be reconnected.",
	);
	expect(bike.pasteExample).toBe("Station\tTrips\nMarket\t4");
});
it("writes the confirmed source, with rows only on request", () => {
	const { files: bike } = files();
	expect(JSON.parse(bike.serialize())).toMatchObject({ source });
	expect(JSON.parse(bike.serialize())).not.toHaveProperty("rows");
	expect(JSON.parse(bike.serialize({ includeData: true })).rows).toHaveLength(
		4,
	);
});
it("reads the confirmed Code, not Code that still waits for an answer", async () => {
	const confirmed = "minimum = 1\nhigher = 2";
	// Each name moves to the other number, so Studio has to ask first.
	const waiting = "higher = 1\nminimum = 2";
	const { files: bike, core, engine } = files(confirmed);
	const written = () => JSON.parse(bike.serialize()).source;
	expect(written()).toBe(confirmed);
	core.source?.change(waiting);
	expect((await core.source?.submit())?.status).toBe("confirm");
	// The engine has evaluated the new text, and nobody has agreed to it.
	expect(engine.read().snapshot.source).toBe(waiting);
	expect(written()).toBe(confirmed);
	expect(
		(
			await core.source?.submit({
				confirmRenames: [
					{ from: "minimum", to: "higher" },
					{ from: "higher", to: "minimum" },
				],
			})
		)?.status,
	).toBe("committed");
	expect(written()).toBe(waiting);
});
it("refuses to write a project that has no Code", () => {
	const bike = bikeFiles(
		{ read: () => ({ ...openBike().core.read(), document: undefined }) },
		{ table: bikeInput(), external: false },
		async () => openBike().session,
	);
	expect(() => bike.serialize()).toThrow("This project has no Code to save.");
});
it("opens what it wrote as a session, and an empty project", async () => {
	const { files: bike, open, session } = files();
	const opened: StudioSession = await bike.prepare(bike.serialize()).open();
	expect(opened).toBe(session);
	expect(open).toHaveBeenLastCalledWith(bikeInput(), source, false);
	await bike.create?.();
	expect(open).toHaveBeenLastCalledWith(undefined, "");
});
it("asks for rows that a file leaves out, and refuses other files", async () => {
	const text = 'stations = input("Stations")';
	const { files: bike, open } = files(text, true);
	const project = bike.prepare(bike.serialize());
	expect(project.missingInput).toBe("Stations");
	await project.csv?.("Station,Trips\nNorth,4").open();
	expect(open).toHaveBeenLastCalledWith(
		expect.objectContaining({ rows: [expect.anything()] }),
		text,
		true,
	);
	expect(() => bike.prepare("{}")).toThrow();
});
