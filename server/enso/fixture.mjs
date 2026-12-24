import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trackSource } from "./graph.mjs";
import { projectData } from "./project-data.mjs";
import { duringStartup, forceAndWait } from "./session.mjs";

export function reportRetained(dir) {
	console.error(
		"Studio retained its temporary directory until the engine exits",
		dir,
	);
}

/** The module that Enso tables opens with. */
export const tripsSource = `from Standard.Base import all
from Standard.Table import all

main =
    trips = Table.new [["Trips", [384, 212, 161, 98]], ["Station", ["North", "East", "West", "South"]]]
    count = trips.row_count
    count + 0
`;
export async function createFixture(
	engine,
	signal,
	saved,
	remove = rm,
	blank = false,
) {
	const dir = await mkdtemp(join(tmpdir(), "studio-project-"));
	const project = join(dir, "Studio");
	let child, exited;
	async function close() {
		if (child?.pid && child.exitCode === null && !child.signalCode) {
			try {
				await forceAndWait(child, exited, (launcher) => {
					if (!launcher.kill("SIGKILL"))
						throw Error("Launcher termination failed.");
				});
			} catch (error) {
				reportRetained(dir);
				throw Object.assign(error, { retryCleanup: close });
			}
		}
		try {
			await remove(dir, { force: true, recursive: true, maxRetries: 4 });
		} catch (error) {
			console.error(
				"Studio could not remove its temporary directory",
				dir,
				error.code,
			);
			throw Object.assign(error, { retryCleanup: close });
		}
	}
	try {
		signal?.throwIfAborted();
		const deadline = AbortSignal.timeout(30000);
		const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
		// Helpers must not keep the launcher's output pipes open after exit.
		child = spawn(engine, ["--new", project], {
			stdio: "ignore",
			windowsHide: true,
		});
		// An abort can emit error before the process has actually closed.
		let failure;
		child.on("error", (error) => {
			failure ??= error;
		});
		exited = new Promise((resolve) => child.once("close", resolve));
		const code = await duringStartup(exited, stop);
		stop.throwIfAborted();
		if (failure) throw failure;
		if (code !== 0) throw new Error("Enso project creation failed.");
		await writeFile(
			join(project, "src", "Main.enso"),
			saved?.content ??
				saved ??
				(await trackSource(
					blank
						? `from Standard.Base import all
from Standard.Table import all

main =
    Nothing
`
						: tripsSource,
				)),
		);
		const files = await projectData(project, saved?.files);
		return { project, close, files };
	} catch (error) {
		await close();
		throw error;
	}
}
