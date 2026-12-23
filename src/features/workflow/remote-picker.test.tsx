import type { DiscoveryResult } from "@analytics-studio/sdk";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { AddStep } from "./add-step";

it("resolves remote operations in the shared picker and explains unsupported arguments", async () => {
	let answer: (d: DiscoveryResult) => void = () => {
		throw Error("Missing request");
	};
	const discover = vi.fn(
		() =>
			new Promise<DiscoveryResult>((resolve) => {
				answer = resolve;
			}),
	);
	const session = {
		discovery: { discover },
		graph: {
			graphId: "project",
			revision: 4,
			capabilities: { source: true, execution: true, history: false },
			nodes: [
				{
					id: "a",
					name: "table",
					inputs: [],
					outputs: [{ id: "out", type: "Table" }],
				},
			],
		},
	};
	render(
		<AddStep
			trigger={createRef()}
			producer="a"
			session={session}
			disabled={false}
			focusAdded={() => {}}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (dialog)
		dialog.showModal = () => {
			dialog.open = true;
		};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	expect(screen.getByText("Loading components…")).toBeDefined();
	expect(discover).toHaveBeenCalledWith({
		graphId: "project",
		revision: 4,
		context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
	});
	answer({
		kind: "components",
		components: [
			{
				name: "choose",
				key: "A.choose",
				qualifiedName: "A.choose",
				category: "A",
				label: "choose",
				unavailable: "Column editor unavailable.",
				result: "Table",
				aliases: [],
				arguments: [
					{
						label: "field",
						choices: ["Ascending", "Descending"],
						type: "Column",
					},
				],
				defaults: [""],
			},
		],
	});
	const option = await screen.findByRole("button", {
		name: "choose · from table",
	});
	expect(option.textContent).toContain("A.choose");
	fireEvent.click(option);
	expect(screen.getByText("Ascending, Descending")).toBeDefined();
	expect(screen.queryByRole("combobox")).toBeNull();
	expect(screen.getByText("Column editor unavailable.")).toBeDefined();
	expect(screen.getByLabelText("Step name").hasAttribute("readOnly")).toBe(
		true,
	);
	expect(
		screen.getByRole("button", { name: "Add" }).hasAttribute("disabled"),
	).toBe(true);
});
it("drops a late response on project change and shows typed overloads before selection", async () => {
	let finish: (result: DiscoveryResult) => void = () => {
		throw Error("Not started");
	};
	const pending = new Promise<DiscoveryResult>((resolve) => {
		finish = resolve;
	});
	const graph = {
		graphId: "old",
		revision: 0,
		capabilities: { source: true, execution: true, history: false },
		nodes: [
			{
				id: "a",
				name: "table",
				inputs: [],
				outputs: [{ id: "out", type: "Table" }],
			},
		],
	};
	const props = {
		trigger: createRef<HTMLButtonElement>(),
		producer: "a",
		disabled: false,
		focusAdded: () => {},
	};
	const picker = (
		graphId: string,
		discover: () => Promise<DiscoveryResult>,
	) => (
		<AddStep
			{...props}
			session={{ graph: { ...graph, graphId }, discovery: { discover } }}
		/>
	);
	const { rerender } = render(picker("old", () => pending));
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing picker");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	const entry = (type: string) => ({
		name: "choose",
		key: type,
		receiverType: "A." + type,
		qualifiedName: "A.choose",
		category: "A",
		label: "choose",
		result: "Table",
		aliases: [],
		arguments: [
			{
				label: "value",
				type,
				optional: true,
				choices: [],
				defaultExpression: "Zero",
			},
		],
		defaults: [""],
	});
	rerender(
		picker("new", async () => ({
			kind: "components",
			components: [entry("Text"), entry("Integer")],
		})),
	);
	const rows = await screen.findAllByRole("button", {
		name: "choose · from table",
	});
	await act(async () => finish({ kind: "components", components: [] }));
	expect(
		screen.getAllByRole("button", { name: "choose · from table" }),
	).toHaveLength(2);
	expect(rows[0]?.textContent).toContain("value: Text = Zero");
	const stars = screen.getAllByRole("button", {
		name: "Favourite choose · from table",
	});
	expect(stars[0]?.getAttribute("aria-describedby")).toBe(
		rows[0]?.getAttribute("aria-describedby"),
	);
	expect(rows[1]?.textContent).toContain("A.Integer");
	expect(rows[1]?.textContent).toContain("value: Integer = Zero");
});

it("shows typed overloads and defaults from synchronous discovery", async () => {
	const { StructuredGraph } = await import("@analytics-studio/sdk");
	const editor = StructuredGraph.create("project");
	const discover = () => ({
		kind: "components" as const,
		components: ["Text", "Integer"].map((type) => ({
			key: type,
			name: "choose",
			label: "choose",
			category: "A",
			aliases: [],
			result: "Table",
			arguments: [
				{
					label: "value",
					type,
					choices: [],
					optional: true,
					defaultExpression: "Zero",
				},
			],
			defaults: [""],
		})),
	});
	Object.assign(editor, { discover });
	render(
		<AddStep
			trigger={createRef()}
			session={{ editor, changed: () => {}, locked: false }}
			disabled={false}
			focusAdded={() => {}}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing picker");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button"));
	const rows = screen.getAllByRole("button", { name: "choose" });
	expect(rows[0]?.textContent).toContain("value: Text = Zero");
	expect(rows[1]?.textContent).toContain("value: Integer = Zero");
});

it.each([409, 503])(
	"explains how to recover a lost discovery session (%i)",
	async (status) => {
		vi.stubEnv("STUDIO_LOCAL", "1");
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(null, { status })),
		);
		try {
			const { providers } = await import("@/projects");
			const project = providers.enso?.connect();
			if (!project) throw Error("Missing provider");
			try {
				await expect(
					project.discovery.discover({
						graphId: "local",
						revision: 0,
						context: { kind: "source" },
					}),
				).rejects.toThrow(/reopen.*File/i);
			} finally {
				project.close();
			}
		} finally {
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
	},
);

it("starts fresh discovery when reopened before the queued close event", async () => {
	let finish!: (answer: DiscoveryResult) => void;
	const pending = new Promise<DiscoveryResult>((resolve) => {
		finish = resolve;
	});
	const discover = vi
		.fn()
		.mockReturnValueOnce(pending)
		.mockResolvedValueOnce({ kind: "unavailable", message: "New request" })
		.mockResolvedValueOnce({ kind: "unavailable", message: "Third request" });
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { source: true, execution: true, history: false },
		nodes: [
			{
				id: "a",
				name: "table",
				inputs: [],
				outputs: [{ id: "out", type: "Table" }],
			},
		],
	};
	render(
		<AddStep
			session={{ graph, discovery: { discover } }}
			producer="a"
			disabled={false}
			trigger={createRef()}
			focusAdded={() => {}}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing dialog");
	dialog.showModal = () => {
		dialog.open = true;
	};
	const trigger = screen.getByRole("button", { name: "Add step from table" });
	const reopen = () => {
		dialog.open = false;
		fireEvent.click(trigger);
		fireEvent(dialog, new Event("close"));
	};
	fireEvent.click(trigger);
	reopen();
	expect(discover).toHaveBeenCalledTimes(2);
	await screen.findByText("New request");
	await act(async () =>
		finish({ kind: "unavailable", message: "Old request" }),
	);
	expect(screen.queryByText("Old request")).toBeNull();
	reopen();
	await screen.findByText("Third request");
});
it("allows a writable provider to validate a non-numeric choice through SDK preview", async () => {
	const previewGraphEdit = vi.fn(() => ({
		status: "ready" as const,
		description: "Choose",
		affected: [],
	}));
	const commitGraphEdit = vi.fn(async () => ({
		status: "rejected" as const,
		message: "Retain draft",
	}));
	const discovery = {
		discover: async (): Promise<DiscoveryResult> => ({
			kind: "components",
			components: [
				{
					name: "sort",
					label: "Sort",
					key: "sort",
					result: "Table",
					category: "Ordering",
					aliases: [],
					arguments: [{ label: "Order", choices: ["Ascending", "Descending"] }],
					defaults: [""],
				},
			],
		}),
	};
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: { history: false, execution: true, source: true },
		nodes: [
			{
				id: "a",
				name: "table",
				inputs: [],
				outputs: [{ id: "out", type: "Table" }],
			},
		],
	};
	const session = {
		discovery,
		graph,
		writer: { previewGraphEdit, commitGraphEdit },
	};
	render(
		<AddStep
			trigger={createRef()}
			producer="a"
			session={session}
			disabled={false}
			focusAdded={() => {}}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing picker");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Sort · from table" }),
	);
	expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("");
	fireEvent.change(screen.getByRole("combobox"), {
		target: { value: "Descending" },
	});
	expect(previewGraphEdit).toHaveBeenLastCalledWith(
		expect.objectContaining({
			commands: [expect.objectContaining({ values: ["Descending"] })],
		}),
	);
	fireEvent.click(screen.getByRole("button", { name: "Add" }));
	expect((await screen.findByRole("alert")).textContent).toBe("Retain draft");
	expect(commitGraphEdit).toHaveBeenCalledOnce();
});

it("discovers independent sources and submits free text without a receiver", async () => {
	const discover = vi.fn(
		async (): Promise<DiscoveryResult> => ({
			kind: "components",
			components: [
				{
					name: "data",
					label: "New table",
					key: "Table.new",
					result: "Table",
					category: "Tables",
					aliases: [],
					arguments: [{ label: "columns", choices: [], literal: true }],
					defaults: [""],
				},
			],
		}),
	);
	const commitGraphEdit = vi.fn(async () => ({
		status: "rejected" as const,
		message: "Invalid columns",
	}));
	const session = {
		graph: {
			graphId: "g",
			revision: 2,
			capabilities: {
				history: true,
				source: true,
				execution: true,
				createSource: true,
			},
			nodes: [],
		},
		discovery: { discover },
		writer: {
			previewGraphEdit: () => ({
				status: "ready" as const,
				affected: [],
				description: "Create",
			}),
			commitGraphEdit,
		},
	};
	render(
		<AddStep
			trigger={createRef()}
			session={session}
			disabled={false}
			focusAdded={() => {}}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing picker");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add source" }));
	expect(discover).toHaveBeenCalledWith({
		graphId: "g",
		revision: 2,
		context: { kind: "source" },
	});
	fireEvent.click(await screen.findByRole("button", { name: "New table" }));
	const columns = screen.getByLabelText("columns");
	expect(columns.getAttribute("inputmode")).toBe("text");
	fireEvent.change(columns, { target: { value: "[column]" } });
	fireEvent.click(screen.getByRole("button", { name: "Add" }));
	expect((await screen.findByRole("alert")).textContent).toBe(
		"Invalid columns",
	);
	expect(commitGraphEdit).toHaveBeenCalledWith({
		graphId: "g",
		baseRevision: 2,
		commands: [
			{
				kind: "create",
				name: "data",
				operationId: "Table.new",
				values: ["[column]"],
			},
		],
	});
	expect(screen.getByDisplayValue("[column]")).toBe(columns);
});
