/** Whether the browser tests run against a real Enso engine that accepts edits. */
export const engine =
	process.env.STUDIO_ENSO_EDIT === "1" &&
	!!process.env.ENSO_BIN &&
	!!process.env.ENSO_IDE_ROOT;
