import { expect, it } from "vitest";
import { exampleClient } from "./example";

it("provides a table and a scalar from the same sample", async () => {
	const snapshot = await exampleClient.readWorkflow();
	expect(snapshot.steps.map((step) => step.result.kind)).toEqual([
		"table",
		"scalar",
	]);
	expect(snapshot.steps[1]?.result).toEqual({ kind: "scalar", value: 855 });
	expect(snapshot.source.split("\n")).toEqual(
		snapshot.steps.map((step) => `${step.name} = ${step.expression}`),
	);
});
