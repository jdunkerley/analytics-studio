import { expect, it } from "vitest";
import { canEdit, type SessionState } from "./index";

const idle: SessionState = {
	graph: {
		graphId: "g",
		revision: 0,
		nodes: [],
		capabilities: { source: false, execution: false, history: false },
	},
	capabilities: { code: "none", execution: false, history: false },
	logs: [],
	connection: "open",
	history: { position: 0, canUndo: false, canRedo: false },
};

it("accepts graph edits only on an open session with no write or draft", () => {
	expect(canEdit(idle)).toBe(true);
	expect(canEdit({ ...idle, pending: { kind: "edit" } })).toBe(false);
	expect(canEdit({ ...idle, connection: "lost" })).toBe(false);
	expect(canEdit({ ...idle, connection: "closed" })).toBe(false);
	expect(
		canEdit({
			...idle,
			draft: { source: "x", baseRevision: 0, status: "editing" },
		}),
	).toBe(false);
});
