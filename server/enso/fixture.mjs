import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { trackSource } from "./graph.mjs";

export async function createFixture(engine, signal) {
	const dir = await mkdtemp(join(tmpdir(), "studio-project-"));
	const project = join(dir, "Studio");
	const close = () => rm(dir, { force: true, recursive: true, maxRetries: 4 });
	try {
		await promisify(execFile)(engine, ["--new", project], {
			signal,
			windowsHide: true,
			timeout: 30000,
		});
		await writeFile(
			join(project, "src", "Main.enso"),
			await trackSource(`from Standard.Base import all
from Standard.Table import all

main =
    trips = Table.new [["Trips", [384, 212, 161, 98]], ["Station", ["North", "East", "West", "South"]]]
    count = trips.row_count
    count + 0
`),
		);
		return { project, close };
	} catch (error) {
		await close();
		throw error;
	}
}
