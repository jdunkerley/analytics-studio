import { StructuredGraph, structuredSession } from "@analytics-studio/sdk";
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { expect, it, vi } from "vitest";
import { useOpenSession } from "./studio";

function mount(options?: { wrapper: typeof StrictMode }) {
	const open = vi.fn(structuredSession);
	const opened = () => open.mock.results.map((r) => r.value.read().connection);
	const hook = renderHook(
		(graph: StructuredGraph | undefined) => useOpenSession(graph, open),
		{ initialProps: StructuredGraph.create("first"), ...options },
	);
	return { hook, opened, graphId: () => hook.result.current?.read().graph };
}
it("closes the session that it opened, also under StrictMode, which opens two", () => {
	const { hook, opened, graphId } = mount({ wrapper: StrictMode });
	expect(graphId()).toMatchObject({ graphId: "first" });
	expect(hook.result.current?.read().connection).toBe("open");
	expect(opened()).toEqual(["closed", "open"]);
	act(() => hook.unmount());
	expect(opened()).toEqual(["closed", "closed"]);
});
it("replaces the session with its subject and has none without one", () => {
	const { hook, opened, graphId } = mount();
	hook.rerender(StructuredGraph.create("second"));
	expect(graphId()).toMatchObject({ graphId: "second" });
	expect(opened()).toEqual(["closed", "open"]);
	hook.rerender(undefined);
	expect(graphId()).toBeUndefined();
	expect(opened()).toEqual(["closed", "closed"]);
});
