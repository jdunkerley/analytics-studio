import {
	createStudioSession,
	type DiscoveryResult,
	StructuredGraph,
	type StudioSession,
	structuredSession,
} from "@analytics-studio/sdk";
import {
	act,
	fireEvent,
	render,
	renderHook,
	screen,
} from "@testing-library/react";
import { type ComponentProps, createRef, useEffect } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import { conditions } from "@/enso-conditions";
import {
	type Remote,
	RemoteStudio,
	useRemoteSession,
} from "@/test/remote-session";
import { AddStep } from "./add-step";
import { ArgumentWidget, CardArguments } from "./arguments";
import { Calls, useCalls } from "./calls";
import { Outputs } from "./outputs";
import { WorkflowCanvas } from "./workflow-canvas";

/** The picker over a session that answers with these props. */
function Picker({
	remote,
	lost,
	opened,
	...props
}: {
	remote: Remote;
	lost?: boolean;
	opened?: (session: StudioSession) => void;
} & Omit<ComponentProps<typeof AddStep>, "session">) {
	const session = useRemoteSession(remote, lost);
	useEffect(() => opened?.(session), [opened, session]);
	return <AddStep {...props} session={session} />;
}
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
	const picker = render(
		<Picker
			trigger={createRef()}
			producer="a"
			remote={session}
			disabled={false}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing dialog");
	const trigger = screen.getByRole("button", { name: "Add step from table" });
	vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
		new DOMRect(innerWidth - 70, 100, 28, 28),
	);
	Object.defineProperty(dialog, "offsetWidth", {
		get: () => (dialog.querySelector(".catalogue") ? 760 : 390),
	});
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	expect(screen.getByText("Loading components…")).toBeDefined();
	expect(
		parseFloat(dialog.style.left) + dialog.offsetWidth,
	).toBeLessThanOrEqual(innerWidth - 12);
	expect(discover).toHaveBeenCalledWith({
		graphId: "project",
		revision: 4,
		context: { kind: "append", producer: { nodeId: "a", portId: "out" } },
	});
	const initial: DiscoveryResult = {
		kind: "components",
		components: [
			{
				name: "choose",
				key: "A.choose",
				qualifiedName: "A.choose",
				documentation: "Choose a column.",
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
	};
	answer(initial);
	const option = await screen.findByRole("button", {
		name: "choose · from table",
	});
	const search = screen.getByRole("searchbox") as HTMLInputElement;
	search.focus();
	fireEvent.change(search, { target: { value: "cho" } });
	picker.rerender(
		<Picker
			trigger={createRef()}
			producer="a"
			remote={{ ...session, graph: { ...session.graph } }}
			disabled={false}
		/>,
	);
	expect(discover).toHaveBeenCalledTimes(2);
	fireEvent.click(option);
	expect(screen.queryByText("Ascending, Descending")).toBeNull();
	expect(screen.getByText(/Refreshing components/)).toBeDefined();
	await act(async () =>
		answer({
			...initial,
			components: initial.components.map((d) => ({
				...d,
				arguments: d.arguments.map((a) => ({
					...a,
					choices: ["Ascending", "Descending", "Natural"],
				})),
			})),
		}),
	);
	expect(document.activeElement).toBe(search);
	expect(search.value).toBe("cho");
	expect(
		parseFloat(dialog.style.left) + dialog.offsetWidth,
	).toBeLessThanOrEqual(innerWidth - 12);
	expect(
		document.querySelector(".component-row[data-selected=true] [hidden]")
			?.textContent,
	).toContain("A.choose");
	expect(screen.getByRole("button", { name: "Help for choose" })).toBeTruthy();
	Object.defineProperty(dialog, "offsetHeight", {
		get: () => (dialog.querySelector(".back") ? 900 : 330),
	});
	vi.stubGlobal("innerHeight", 390);
	try {
		vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
			new DOMRect(400, 175, 28, 28),
		);
		fireEvent(window, new Event("resize"));
		expect.soft(parseFloat(dialog.style.maxHeight)).toBeGreaterThanOrEqual(330);
	} finally {
		vi.unstubAllGlobals();
	}
	for (const y of [innerHeight - 60, innerHeight / 2 - 10]) {
		vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
			new DOMRect(20, y, 28, 28),
		);
		fireEvent(window, new Event("resize"));
		expect
			.soft(parseFloat(dialog.style.top) + parseFloat(dialog.style.maxHeight))
			.toBeLessThanOrEqual(innerHeight - 12);
	}
	fireEvent.click(option);
	expect(screen.getByText("Ascending, Descending, Natural")).toBeDefined();
	expect(screen.queryByRole("combobox")).toBeNull();
	expect(screen.getByRole("heading", { name: "Documentation" })).toBeTruthy();
	expect(screen.getAllByText("Choose a column.")).toHaveLength(1);
	expect(screen.getByText("Column editor unavailable.")).toBeDefined();
	expect(screen.queryByLabelText("Step name")).toBeNull();
	expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
	const refresh = async (result: DiscoveryResult) => {
		picker.rerender(
			<Picker
				trigger={createRef()}
				producer="a"
				remote={{ ...session, graph: { ...session.graph } }}
				disabled={false}
			/>,
		);
		await act(async () => answer(result));
		expect.soft(document.activeElement === search).toBe(true);
		expect(search.value).toBe("cho");
	};
	await refresh({
		...initial,
		components: initial.components.map(({ unavailable: _, ...d }) => d),
	});
	expect.soft(screen.queryByText("This project is read-only.")).toBeNull();
	await refresh(initial);
	fireEvent.click(screen.getByRole("button", { name: "choose · from table" }));
	await refresh({ kind: "unavailable", message: "Offline" });
	expect.soft(screen.queryByText("Offline") !== null).toBe(true);
	await refresh(initial);
	screen.getByRole("button", { name: "choose · from table" }).focus();
	await refresh({ kind: "components", components: [] });
	if (!dialog) throw Error();
	dialog.open = false;
	fireEvent(dialog, new Event("close"));
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	expect(screen.getByText("Loading components…")).toBeDefined();
	await act(async () => answer(initial));
	const again = screen.getByRole("searchbox");
	expect(document.activeElement).toBe(again);
	fireEvent.change(again, { target: { value: "cho" } });
	for (const result of [
		{ kind: "components" as const, components: [] },
		{ kind: "unavailable" as const, message: "Offline" },
		initial,
	]) {
		picker.rerender(
			<Picker
				trigger={createRef()}
				producer="a"
				remote={{ ...session, graph: { ...session.graph } }}
				disabled={false}
			/>,
		);
		await act(async () => answer(result));
		expect(screen.getByRole("searchbox")).toBe(again);
		expect(document.activeElement).toBe(again);
		expect((again as HTMLInputElement).value).toBe("cho");
	}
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
	};
	const picker = (
		graphId: string,
		discover: () => Promise<DiscoveryResult>,
	) => (
		<Picker
			{...props}
			remote={{ graph: { ...graph, graphId }, discovery: { discover } }}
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
	const describe = (row?: HTMLElement) =>
		document.getElementById(row?.getAttribute("aria-describedby") ?? "")
			?.textContent;
	expect(describe(rows[0])).toContain("value: Text = Zero");
	const stars = screen.getAllByRole("button", {
		name: "Favourite choose · from table",
	});
	expect(stars[0]?.getAttribute("aria-describedby")).toBe(
		rows[0]?.getAttribute("aria-describedby"),
	);
	expect(describe(rows[1])).toContain("A.Integer");
	expect(describe(rows[1])).toContain("value: Integer = Zero");
});

it("shows typed overloads and defaults from synchronous discovery", async () => {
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
			session={createStudioSession(structuredSession(editor))}
			disabled={false}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing picker");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button"));
	const rows = await screen.findAllByRole("button", { name: "choose" });
	const describe = (row?: HTMLElement) =>
		document.getElementById(row?.getAttribute("aria-describedby") ?? "")
			?.textContent;
	expect(describe(rows[0])).toContain("value: Text = Zero");
	expect(describe(rows[1])).toContain("value: Integer = Zero");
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
		<Picker
			remote={{ graph, discovery: { discover } }}
			producer="a"
			disabled={false}
			trigger={createRef()}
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
function canvas(initial: Remote, wire = false) {
	const view = (remote: Remote, locked = false) => (
		<RemoteStudio
			remote={
				locked
					? {
							...remote,
							draft: { source: "", baseRevision: 0, status: "pending" },
						}
					: remote
			}
		>
			{(session) => (
				<WorkflowCanvas
					session={session}
					addTrigger={createRef()}
					nodes={remote.graph.nodes.map((n) => ({
						...n,
						kind: "table",
						bindings:
							wire && n.id === "a"
								? [{ stepId: "b", argument: "self", offset: 0, kind: "scalar" }]
								: undefined,
						source: {
							id: n.id,
							name: n.name,
							expression: "data",
							result: { kind: "scalar", value: 1 },
						},
					}))}
				/>
			)}
		</RemoteStudio>
	);
	const { rerender } = render(view(initial));
	for (const d of document.querySelectorAll("dialog")) {
		d.showModal = () => {
			d.open = true;
		};
		d.close = () => {
			d.open = false;
			fireEvent(d, new Event("close"));
		};
	}
	return (next: Remote, locked = false) => rerender(view(next, locked));
}
function writableProject(graphId: string) {
	const component = {
		key: "take",
		name: "take",
		label: "Take",
		result: "Table",
		category: "Table",
		aliases: [],
		arguments: [
			{
				label: "count",
				literal: true,
				choices: [],
				widget: "integer" as const,
			},
		],
		defaults: ["10"],
	};
	return {
		graph: {
			graphId,
			revision: 1,
			capabilities: { source: true, execution: true, history: false },
			nodes: [
				{
					id: "a",
					name: "table",
					inputs: [],
					outputs: [{ id: "out", type: "Table" }],
					parameters: component,
				},
			],
		},
		discovery: {
			discover: async () => ({
				kind: "components" as const,
				components: [component],
			}),
		},
		changed: vi.fn(),
		writer: {
			previewGraphEdit: () => ({
				status: "ready" as const,
				description: "Edit",
				affected: ["a"],
			}),
			commitGraphEdit: vi.fn(async () => ({
				status: "committed" as const,
				description: "Edit",
				affected: ["a"],
				revision: 2,
			})),
		},
	};
}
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
	canvas(session);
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
	canvas(session);
	fireEvent.click(screen.getByRole("button", { name: "Add source" }));
	expect(discover).toHaveBeenCalledWith({
		graphId: "g",
		revision: 2,
		context: { kind: "source" },
	});
	fireEvent.click(await screen.findByRole("button", { name: "New table" }));
	const columns = screen.getByLabelText("columns");
	expect(columns.getAttribute("type")).toBe("text");
	fireEvent.change(columns, { target: { value: "[column]" } });
	fireEvent.blur(columns);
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
	expect(screen.getByDisplayValue("[column]")).toBeTruthy();
});
it("edits a discovered call with required feeds and removable named options", async () => {
	const discover = vi.fn(
		async (): Promise<DiscoveryResult> => ({
			kind: "components",
			components: [
				{
					key: "combine",
					label: "combine",
					name: "combine",
					result: "Table",
					aliases: [],
					category: "Table",
					arguments: [
						{
							label: "right",
							type: "Table",
							choices: ["second"],
							editor: "feed",
						},
						{
							label: "flag",
							type: "Boolean",
							optional: true,
							choices: ["True", "False"],
							editor: "expression",
							literal: true,
						},
						{
							label: "prefix",
							type: "Text",
							optional: true,
							choices: [],
							literal: true,
							editor: "text",
						},
					],
					defaults: ["second", "", ""],
				},
			],
		}),
	);
	const graph = {
		graphId: "g",
		revision: 1,
		capabilities: {
			history: true,
			execution: true,
			source: true,
			editSource: true,
		},
		nodes: ["first", "second", "pair"].map((name) => ({
			id: name,
			name,
			inputs: [],
			outputs: [{ id: "result", type: "Table" }],
		})),
	};
	const previewGraphEdit = vi.fn(() => ({
		status: "ready" as const,
		description: "update",
		affected: ["pair"],
	}));
	const commitGraphEdit = vi.fn(async () => ({
		status: "rejected" as const,
		message: "test rejection",
	}));
	const r = await discover();
	if (r.kind !== "components") throw Error();
	canvas({
		graph: {
			...graph,
			nodes: graph.nodes.map((n) =>
				n.id === "pair" ? { ...n, parameters: r.components[0] } : n,
			),
		},
		discovery: { discover },
		writer: { previewGraphEdit, commitGraphEdit },
	});
	const button = (name: string) => screen.getByRole("button", { name });

	expect(
		((await screen.findByLabelText("right")) as HTMLSelectElement).value,
	).toBe("second");
	expect(screen.queryByLabelText("prefix")).toBeNull();
	fireEvent.click(button("Add argument to pair"));
	fireEvent.click(button("prefix"));
	expect(previewGraphEdit).not.toHaveBeenCalled();
	fireEvent.change(screen.getByLabelText("prefix"), {
		target: { value: "New " },
	});
	fireEvent.click(button("Remove prefix"));
	fireEvent.click(button("Add argument to pair"));
	fireEvent.click(button("flag"));
	fireEvent.change(screen.getByRole("combobox", { name: "flag" }), {
		target: { value: "False" },
	});

	expect(await screen.findByText("test rejection")).toBeTruthy();
	expect(commitGraphEdit).toHaveBeenCalledWith(
		expect.objectContaining({
			commands: [
				expect.objectContaining({
					kind: "configure",
					nodeId: "pair",
					values: ["second", "False", ""],
				}),
			],
		}),
	);
});

it.each([
	"waiting",
	"complete",
	"lost required",
	"lost optional",
	"during refresh",
	"same revision",
	"unavailable once",
	"metadata pending",
	"drag metadata",
	"wire pending",
	"condition staged",
	"during mixed",
	"during reuse",
	"during typed reuse",
	"during widget reuse",
	"during widget removal",
	"during widget replacement",
	"during widget focus",
])("handles delayed feed rediscovery: %s", async (scenario) => {
	const wire = scenario === "wire pending";
	const staged = scenario === "condition staged";
	const drag = wire || staged || scenario === "drag metadata";
	const metadata = drag || scenario === "metadata pending";
	let pendingRefresh = metadata || scenario === "unavailable once";
	const focused = scenario === "during widget focus";
	const replacing = focused || scenario === "during widget replacement";
	const complete = scenario !== "waiting" && !replacing;
	const lost = scenario.startsWith("lost");
	const during = scenario.startsWith("during");
	const widget = scenario.startsWith("during widget");
	const removed = scenario === "during widget removal";
	const typed = widget || scenario === "during typed reuse";
	const mixed = typed || scenario === "during mixed";
	const reuse = typed || scenario === "during reuse";
	const commitGraphEdit = vi.fn(async () => ({
		status: "committed" as const,
		revision: 3,
		description: "Add",
		affected: ["added"],
	}));

	let resolve!: (r: DiscoveryResult) => void;
	const promise = new Promise<DiscoveryResult>((done) => {
		resolve = done;
	});
	const component = {
		key: "combine",
		name: "combine",
		label: "combine",
		result: "Table",
		category: "Table",
		aliases: [],
		defaults: ["", "", ""],
		arguments: [
			{
				label: "right",
				literal: mixed,
				editor: mixed ? ("expression" as const) : ("feed" as const),
				feeds: ["old"],
				choices: ["old"],
				optional: scenario === "lost optional",
			},
			{ label: "n", choices: [] },
			{ label: "missing", choices: [] },
		],
	};
	const remote = {
		graph: {
			graphId: "g",
			revision: 1,
			capabilities: { history: true, execution: true, source: true },
			nodes: [
				{
					id: "id",
					name: "old",
					inputs: [],
					outputs: [{ id: "out", type: "Table" }],
				},
			],
		},
		discovery: {
			discover: async () => {
				await promise;
				if (pendingRefresh) {
					return {
						kind: "unavailable" as const,
						message: "refreshing",
						retryable: true,
					};
				}
				return promise;
			},
		},
		writer: {
			previewGraphEdit: () => ({
				status: "ready" as const,
				description: "Add",
				affected: [],
			}),
			commitGraphEdit,
		},
	};
	const hook = renderHook(
		(r: Remote) =>
			useCalls(
				r.graph.nodes.map((n) => ({
					id: n.id,
					name: n.name,
					kind: "table" as const,
					bindings: [],
				})),
				useRemoteSession(r),
				false,
				() => {},
			),
		{ initialProps: remote },
	);
	const calls = () => hook.result.current;
	act(() => calls().start(component));
	function set(i: number, v: string) {
		const c = calls().drafts[0];
		if (!c) throw Error();
		act(() => calls().change(c, i, v));
	}
	if (drag) {
		set(1, "2");
		set(2, "3");
		const captured = calls()
			.targets("id")
			.find((o) => o.valid);
		if (!captured) throw Error("missing drag target");
		hook.rerender({ ...remote, graph: { ...remote.graph } });
		act(() => captured.accept());
		expect(calls().drafts[0]?.values[0]).toBe("old");
		expect(commitGraphEdit).not.toHaveBeenCalled();
		if (wire) {
			expect(calls().pending).toBe(false);
			act(() => calls().setCommitting(true));
			// The canvas uses this state to block leaving during a wire write.
			expect(calls().pending).toBe(true);
		}
		if (staged) act(() => calls().setEditingCondition("other card"));
		pendingRefresh = false;
		await act(async () =>
			resolve({ kind: "components", components: [component] }),
		);
		if (staged) {
			expect(commitGraphEdit).not.toHaveBeenCalled();
			await act(async () => calls().setEditingCondition(undefined));
		}
		if (wire) {
			expect(commitGraphEdit).not.toHaveBeenCalled();
			await act(async () => calls().setCommitting(false));
		}
		expect(commitGraphEdit).toHaveBeenCalledOnce();
		return;
	}
	if (scenario === "same revision") {
		set(1, "2");
		await act(async () => {
			resolve({
				kind: "components",
				components: [
					{
						...component,
						arguments: component.arguments.map((a, i) =>
							i
								? a
								: { ...a, feeds: ["old", "extra"], choices: ["old", "extra"] },
						),
					},
				],
			});
			hook.rerender({ ...remote, graph: { ...remote.graph } });
		});
		expect(calls().drafts[0]?.op.arguments[0]?.feeds).toContain("extra");
		expect(calls().drafts[0]?.values[1]).toBe("2");
		return;
	}
	if (!during || replacing) set(0, "old");
	hook.rerender({
		...remote,
		graph: {
			...remote.graph,
			revision: metadata ? 1 : 2,
			nodes: remote.graph.nodes.flatMap((n) => [
				...(removed ? [] : [{ ...n, name: "renamed" }]),
				...(reuse ? [{ ...n, id: "different" }] : []),
			]),
		},
	});
	set(1, "2");
	if (complete) set(2, "3");
	const card = () => (
		<Calls.Provider value={calls()}>
			<CardArguments id={calls().drafts[0]?.id ?? ""} />
		</Calls.Provider>
	);
	const view = widget ? render(card()) : undefined;
	if (widget) {
		if (replacing)
			fireEvent.change(screen.getByLabelText("right"), {
				target: { value: "" },
			});
		const input = screen.getByLabelText("right expression");
		input.focus();
		if (!focused)
			fireEvent.change(input, {
				target: { value: replacing ? "1 + 2" : " old " },
			});
	} else if (during) set(0, typed ? " old " : "old");
	if (!widget)
		expect(calls().nodes.at(-1)?.bindings).toMatchObject([
			{ argument: "right", stepId: "id" },
		]);
	const choices = removed
		? ["old"]
		: lost
			? []
			: reuse
				? ["renamed", "old"]
				: ["renamed"];
	expect(commitGraphEdit).not.toHaveBeenCalled();
	if (pendingRefresh) vi.useFakeTimers();
	await act(async () =>
		resolve({
			kind: "components",
			components: [
				{
					...component,
					arguments: component.arguments.map((a, i) =>
						i ? a : { ...a, choices, feeds: choices },
					),
				},
			],
		}),
	);
	if (view) {
		view.rerender(card());
		if (focused) {
			const field = screen.getByLabelText("right expression");
			expect(document.activeElement).toBe(field);
			fireEvent.keyDown(field, { key: "Escape" });
			expect(document.activeElement).toBe(screen.getByLabelText("right"));
			expect((screen.getByLabelText("right") as HTMLSelectElement).value).toBe(
				"renamed",
			);
			expect(commitGraphEdit).not.toHaveBeenCalled();
			return;
		}
		if (replacing) {
			expect(document.activeElement).toBe(screen.getByDisplayValue("1 + 2"));
		}
		const input = screen.getByLabelText("right expression");
		await act(async () => {
			fireEvent.keyDown(input, { key: "Enter" });
		});
		if (replacing) {
			expect(calls().drafts[0]?.values).toEqual(["1 + 2", "2", ""]);
			expect(commitGraphEdit).not.toHaveBeenCalled();
			return;
		}
		if (removed) {
			expect(commitGraphEdit).not.toHaveBeenCalled();
			expect(screen.getByRole("alert").textContent).toMatch(/connection lost/i);
			return;
		}
	}
	if (lost) {
		expect(commitGraphEdit).not.toHaveBeenCalled();
		expect(calls().drafts[0]?.values).toEqual(["", "2", "3"]);
		expect(calls().drafts[0]?.error).toContain("right");
	} else if (complete) {
		if (pendingRefresh) {
			try {
				await act(async () => {
					await vi.advanceTimersByTimeAsync(33000);
				});
				expect(calls().drafts[0]?.stale).not.toBe(true);
				pendingRefresh = false;
				await act(async () => {
					await vi.advanceTimersByTimeAsync(1500);
				});
			} finally {
				vi.useRealTimers();
			}
		}

		expect(commitGraphEdit).toHaveBeenCalledTimes(1);
		expect(commitGraphEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				baseRevision: metadata ? 1 : 2,
				commands: [
					expect.objectContaining({
						kind: "create",
						values: ["renamed", "2", "3"],
					}),
				],
			}),
		);
		expect(calls().drafts).toHaveLength(0);
	} else {
		expect(commitGraphEdit).not.toHaveBeenCalled();
		expect(calls().drafts[0]?.values).toEqual(["renamed", "2", ""]);
	}
});

it.each(["revision", "disconnect"])("blocks wire on %s", async (change) => {
	const commitGraphEdit = vi.fn(async () => ({ status: "unchanged" as const }));
	const a = {
		id: "a",
		name: "a",
		inputs: [],
		outputs: [{ id: "result", type: "Table" }],
	};
	const b = { ...a, id: "b", name: "b" };
	const use = (id: string, source: string) => ({
		...a,
		id,
		name: id,
		bindings: [{ stepId: source, argument: "self", kind: "table" as const }],
		inputs: [
			{
				id: "self",
				type: "Table",
				required: true,
				role: "primary" as const,
				binding: {
					kind: "connection" as const,
					source: { nodeId: source, portId: "result" },
				},
			},
		],
	});
	const nodes = [a, b, use("c", "a"), use("d", "b")];
	const renderAt = (revision: number, lost = false) => (
		<RemoteStudio
			lost={lost}
			remote={{
				graph: {
					graphId: "g",
					revision,
					nodes,
					capabilities: {
						history: true,
						source: true,
						execution: true,
						connect: true,
					},
				},
				discovery: {
					discover: async () => ({
						kind: "targets",
						choices: [
							{
								name: "d.self",
								target: { nodeId: "d", portId: "self" },
								command: {
									kind: "swapInputs",
									first: { nodeId: "c", portId: "self" },
									second: { nodeId: "d", portId: "self" },
								},
								preview: {
									status: "ready",
									description: "swap c and d",
									affected: ["c", "d"],
								},
							},
						],
					}),
				},
				writer: {
					commitGraphEdit,
					previewGraphEdit: () => ({ status: "unchanged" }),
				},
			}}
		>
			{(session) => <Outputs step={a} steps={nodes} session={session} />}
		</RemoteStudio>
	);
	const show = HTMLDialogElement.prototype.showModal;
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
		this.close = () => {
			this.open = false;
			fireEvent(this, new Event("close"));
		};
	};
	try {
		const { rerender } = render(renderAt(1));
		fireEvent.click(
			screen.getByRole("button", { name: "Move a connection to c self" }),
		);
		const swap = await screen.findByRole("button", { name: /Swap inputs/ });
		expect(document.activeElement).toBe(swap);
		rerender(change === "disconnect" ? renderAt(1, true) : renderAt(2));
		expect(screen.queryByRole("dialog")).toBeNull();
		fireEvent.click(swap);
		expect(commitGraphEdit).not.toHaveBeenCalled();
		if (change === "disconnect")
			expect(
				(
					screen.getByRole("button", {
						name: /Move a connection/,
					}) as HTMLButtonElement
				).disabled,
			).toBe(true);
	} finally {
		HTMLDialogElement.prototype.showModal = show;
	}
});

it.each([true, false])(
	"ignores pointer gestures on a non-interactive dot (connect=%s)",
	(connect) => {
		const step = {
			id: "a",
			name: "a",
			inputs: [],
			outputs: [{ id: "result", type: "Table" }],
		};
		const draft = {
			id: "draft",
			name: "draft",
			bindings: [{ stepId: "a", argument: "self", kind: "table" as const }],
		};
		const { container } = render(
			<RemoteStudio
				remote={{
					graph: {
						graphId: "g",
						revision: 1,
						nodes: [step],
						capabilities: {
							history: true,
							source: true,
							execution: true,
							connect,
						},
					},
					discovery: { discover: () => ({ kind: "conflict" }) },
					writer: { commitGraphEdit: vi.fn(), previewGraphEdit: vi.fn() },
				}}
			>
				{(session) => (
					<div className="canvas">
						<Outputs step={step} steps={[step, draft]} session={session} />
					</div>
				)}
			</RemoteStudio>,
		);
		const slot = container.querySelector<HTMLElement>("span.output-slot");
		if (!slot) throw Error("Missing draft dot");
		expect(
			screen.queryByRole("button", { name: /Move a connection/ }),
		).toBeNull();
		slot.setPointerCapture = vi.fn();
		slot.hasPointerCapture = () => false;
		fireEvent.pointerDown(slot, { button: 0, pointerId: 1, isPrimary: true });
		expect(slot.setPointerCapture).not.toHaveBeenCalled();
	},
);

it("pages additional suggestions and ignores answers to a previous search", async () => {
	const entry = (name: string) => ({
		name,
		key: name,
		label: name,
		category: "",
		result: "Text",
		aliases: [],
		arguments: [],
		defaults: [],
		qualifiedName: "Other." + name,
		unavailable: "Import required.",
	});
	let finish!: (r: DiscoveryResult) => void;
	const old = new Promise<DiscoveryResult>((resolve) => {
		finish = resolve;
	});
	const discover = vi.fn<Remote["discovery"]["discover"]>(({ search }) => {
		if (!search) return { kind: "components", components: [], version: 7 };
		if (search.keys)
			return {
				kind: "components",
				components: search.keys.includes("find")
					? [{ ...entry("find"), category: "Extra" }]
					: [],
				version: 7,
			};
		if (search.text === "old") return old;
		return {
			kind: "components",
			version: 7,
			next: search.offset ? undefined : 1,
			components: [entry(search.offset ? "find_more" : "find")],
		};
	});
	render(
		<Picker
			trigger={createRef()}
			remote={{
				graph: {
					graphId: "g",
					revision: 1,
					nodes: [],
					capabilities: { source: true, execution: true, history: false },
				},
				discovery: { discover },
			}}
			disabled={false}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing dialog");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add source" }));
	const field = await screen.findByRole("searchbox");
	fireEvent.change(field, { target: { value: "old" } });
	await vi.waitFor(() => expect(discover).toHaveBeenCalledTimes(2));
	fireEvent.change(field, { target: { value: "find" } });
	const more = await screen.findByRole("button", { name: "Show more results" });
	more.focus();
	fireEvent.click(more);
	expect(screen.getByText("Loading more…")).toBeTruthy();
	const loaded = await screen.findByRole("button", { name: "find_more" });
	expect(document.activeElement).toBe(loaded);
	expect(discover.mock.calls.at(-1)?.[0].search).toMatchObject({
		text: "find",
		offset: 1,
		version: 7,
	});
	await act(async () =>
		finish({
			kind: "components",
			version: 7,
			components: [entry("find_wrong")],
		}),
	);
	expect(screen.queryByRole("button", { name: "find_wrong" })).toBeNull();
	expect(screen.getByRole("button", { name: "find" })).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Favourite find" }));
	fireEvent.change(field, { target: { value: "" } });
	expect(screen.queryByRole("button", { name: "find" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Favourites" }));
	expect(await screen.findByRole("button", { name: "find" })).toBeTruthy();
	expect(screen.queryByText("Extra")).toBeNull();
});

function searchPicker(menu = ["near"], paged = true, fail = false) {
	const entry = (name: string) => ({
		name,
		key: name,
		label: name,
		category: "",
		result: "Text",
		aliases: [],
		arguments: [],
		defaults: [],
		qualifiedName: "Other." + name,
		unavailable: "Import required.",
	});
	const state = { version: 7, fail };
	const discover = vi.fn<Remote["discovery"]["discover"]>(
		async ({ search }) => {
			if (state.fail) throw Error("Could not load components. Try again.");
			return {
				kind: "components",
				version: paged ? state.version : undefined,
				next: search && !search.offset ? 1 : undefined,
				components: search
					? [entry(search.offset ? "find_more" : "find")]
					: menu.map((name) => ({ ...entry(name), unavailable: undefined })),
			};
		},
	);
	const discovery = { discover };
	const trigger = createRef<HTMLButtonElement>();
	let session!: StudioSession;
	const opened = (next: StudioSession) => {
		session = next;
	};
	let refuse!: () => void;
	const writer = {
		previewGraphEdit: () => ({
			status: "ready" as const,
			description: "Edit",
			affected: [],
		}),
		commitGraphEdit: () =>
			new Promise<never>((_, reject) => {
				refuse = () => reject(Error("Not now."));
			}),
	};
	const view = (revision: number) => (
		<Picker
			opened={opened}
			trigger={trigger}
			remote={{
				graph: {
					graphId: "g",
					revision,
					nodes: [],
					capabilities: { source: true, execution: true, history: false },
				},
				discovery,
				writer,
			}}
			disabled={false}
		/>
	);
	const { rerender } = render(view(1));
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing dialog");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add source" }));
	const searches = () =>
		discover.mock.calls.filter(([request]) => request.search).length;
	const initial = () => discover.mock.calls.length - searches();
	return {
		view: (revision: number) => rerender(view(revision)),
		discover,
		/** Start an edit that waits until it is refused. */
		edit() {
			act(() => {
				void session.commit({ graphId: "g", baseRevision: 1, commands: [] });
			});
			return { session, refuse: () => refuse() };
		},
		state,
		searches,
		async refresh(revision = 1) {
			const before = initial();
			rerender(view(revision));
			await vi.waitFor(() => expect(initial()).toBe(before + 1));
			// Effects run as each act ends. Allow the menu, then any repeated
			// search after its delay, then its results.
			for (let i = 0; i < 3; i++)
				await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
		},
	};
}
it("keeps search pages and open details while controls refresh at one suggestion version", async () => {
	const { state, searches, refresh } = searchPicker();
	fireEvent.change(await screen.findByRole("searchbox"), {
		target: { value: "find" },
	});
	fireEvent.click(
		await screen.findByRole("button", { name: "Show more results" }),
	);
	const row = await screen.findByRole("button", { name: "find_more" });
	row.focus();
	expect(searches()).toBe(2);
	await refresh();
	expect(screen.getAllByRole("button", { name: "find_more" })).toEqual([row]);
	expect(document.activeElement).toBe(row);
	expect(searches()).toBe(2);
	fireEvent.click(row);
	expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
	await refresh();
	expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
	// New suggestions can remove the component, so start the search again.
	state.version++;
	await refresh();
	expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
	expect(screen.queryByRole("button", { name: "find_more" })).toBeNull();
	expect(await screen.findByRole("button", { name: "find" })).toBeTruthy();
	expect(searches()).toBe(3);
});

it("asks nothing while an edit runs, and keeps the menu and its pages when it is refused", async () => {
	const { discover, edit } = searchPicker();
	fireEvent.change(await screen.findByRole("searchbox"), {
		target: { value: "find" },
	});
	fireEvent.click(
		await screen.findByRole("button", { name: "Show more results" }),
	);
	await screen.findByRole("button", { name: "find_more" });
	const asked = discover.mock.calls.length;
	const wait = () =>
		act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
	const { session, refuse } = edit();
	await wait();
	expect(session.read().pending).toBeDefined();
	refuse();
	await wait();
	expect(session.read().pending).toBeUndefined();
	expect(discover).toHaveBeenCalledTimes(asked);
	expect(screen.getAllByRole("button", { name: "find_more" })).toHaveLength(1);
});

it("explains a card without an output, without disturbing React", async () => {
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	onTestFinished(() => logged.mockRestore());
	const discover = vi.fn();
	const { graph } = writableProject("g");
	render(
		<Picker
			trigger={createRef()}
			producer="a"
			remote={{
				graph: {
					...graph,
					nodes: graph.nodes.map((node) => ({ ...node, outputs: [] })),
				},
				discovery: { discover },
			}}
			disabled={false}
		/>,
	);
	const dialog = document.querySelector("dialog");
	if (!dialog) throw Error("Missing dialog");
	dialog.showModal = () => {
		dialog.open = true;
	};
	fireEvent.click(screen.getByRole("button", { name: "Add step from table" }));
	expect((await screen.findByRole("alert")).textContent).toBe(
		"Choose one output.",
	);
	expect(screen.queryByText("Loading components…")).toBeNull();
	expect(discover).not.toHaveBeenCalled();
	expect(logged).not.toHaveBeenCalled();
});

it("still says when a search finds nothing after an unrelated warning", async () => {
	const { refresh, view } = searchPicker(["near"], false);
	await screen.findByRole("button", { name: "near" });
	view(1);
	fireEvent.click(screen.getByRole("button", { name: "near" }));
	expect(screen.getByRole("alert").textContent).toContain("Refreshing");
	fireEvent.change(screen.getByRole("searchbox"), {
		target: { value: "zzzz" },
	});
	expect(screen.getByText("No matching operations")).toBeTruthy();
	await refresh();
});

it("shows each search result once after a refresh fails and then recovers", async () => {
	const { state, refresh } = searchPicker();
	fireEvent.change(await screen.findByRole("searchbox"), {
		target: { value: "find" },
	});
	fireEvent.click(
		await screen.findByRole("button", { name: "Show more results" }),
	);
	await screen.findByRole("button", { name: "find_more" });
	state.fail = true;
	await refresh();
	state.fail = false;
	await refresh();
	expect(await screen.findAllByRole("button", { name: "find" })).toHaveLength(
		1,
	);
	expect(
		screen.queryAllByRole("button", { name: "find_more" }).length,
	).toBeLessThanOrEqual(1);
	expect(
		screen.getByRole("button", { name: "Show more results" }),
	).toBeTruthy();
});

it("keeps the typed search when a refresh fails with no initial components", async () => {
	const { state, refresh } = searchPicker([]);
	const field = (await screen.findByRole("searchbox")) as HTMLInputElement;
	fireEvent.change(field, { target: { value: "find" } });
	await screen.findByRole("button", { name: "find" });
	state.fail = true;
	await refresh();
	expect(screen.getByRole("searchbox")).toBe(field);
	expect(screen.getByRole("alert").textContent).toContain("Could not load");
	expect(screen.queryByText("No matching operations")).toBeNull();
	state.fail = false;
	await refresh();
	expect(screen.getByRole("searchbox")).toBe(field);
	expect(field.value).toBe("find");
	expect(await screen.findAllByRole("button", { name: "find" })).toHaveLength(
		1,
	);
});

it("starts a new search after the first components could not be loaded", async () => {
	const { state, searches, refresh } = searchPicker(["near"], true, true);
	// The user can type before the answer, which then takes the field away.
	fireEvent.change(screen.getByRole("searchbox"), {
		target: { value: "find" },
	});
	expect((await screen.findByRole("alert")).textContent).toContain(
		"Could not load",
	);
	expect(screen.queryByRole("searchbox")).toBeNull();
	state.fail = false;
	await refresh();
	expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("");
	expect(screen.getByRole("button", { name: "near" })).toBeTruthy();
	expect(screen.queryByRole("button", { name: "find" })).toBeNull();
	expect(searches()).toBe(0);
});
it("clears the search when the workflow changes under an open picker", async () => {
	const { searches, refresh } = searchPicker();
	fireEvent.change(await screen.findByRole("searchbox"), {
		target: { value: "find" },
	});
	await screen.findByRole("button", { name: "find" });
	await refresh(2);
	const field = (await screen.findByRole("searchbox")) as HTMLInputElement;
	expect(field.value).toBe("");
	expect(screen.queryByRole("button", { name: "find" })).toBeNull();
	expect(screen.getByRole("button", { name: "near" })).toBeTruthy();
	expect(searches()).toBe(1);
});

it.each(["conflict", "unavailable", "initial"] as const)(
	"search recovery for %s",
	async (kind) => {
		let attempts = 0;
		const session: Remote = {
			graph: {
				graphId: "g",
				revision: 0,
				nodes: [],
				capabilities: { source: true, execution: true, history: false },
			},
			discovery: {
				discover: ({ search }) =>
					!search
						? { kind: "components", version: 2, components: [] }
						: kind === "initial" && ++attempts === 1
							? { kind: "unavailable", message: "Search failed." }
							: search.offset
								? kind !== "initial" && ++attempts === 1
									? { kind, message: "Search failed." }
									: { kind: "components", version: 2, components: [] }
								: {
										kind: "components",
										version: 2,
										next: 1,
										components: [
											{
												key: "foo",
												label: "foo",
												name: "foo",
												category: "",
												aliases: [],
												result: "Text",
												arguments: [],
												defaults: [],
												unavailable: "Browse only.",
											},
										],
									},
			},
		};
		const picker = (lost: boolean) => (
			<Picker remote={session} lost={lost} disabled={false} trigger={trigger} />
		);
		const trigger = createRef<HTMLButtonElement>();
		const { rerender } = render(picker(false));
		const dialog = document.querySelector("dialog");
		if (!dialog) throw Error("Missing dialog");
		dialog.showModal = () => {
			dialog.open = true;
		};
		fireEvent.click(screen.getByRole("button", { name: "Add source" }));
		const field = await screen.findByRole("searchbox");
		expect(screen.getByText("Search for a component.")).toBeTruthy();
		fireEvent.change(field, { target: { value: "foo" } });
		if (kind === "initial") {
			await screen.findByText("Search failed.");
			rerender(picker(true));
			expect.soft(screen.queryByText("Retry search")).toBeNull();
			expect.soft(screen.queryByText(/Search disconnected/)).toBeTruthy();
			rerender(picker(false));
			fireEvent.click(screen.getByRole("button", { name: "Retry search" }));
			await screen.findByRole("button", { name: "foo" });
			return;
		}
		const more = await screen.findByText("Show more results");
		more.focus();
		fireEvent.click(more);
		await screen.findByText(
			kind === "conflict"
				? "Suggestions changed. Reopen the picker."
				: "Search failed.",
		);
		if (kind === "unavailable") {
			expect
				.soft(document.activeElement)
				.toBe(screen.getByText("Retry search"));
			fireEvent.click(screen.getByText("Retry search"));
			await vi.waitFor(() => expect(attempts).toBe(2));
		}
		expect(!!screen.queryByRole("button", { name: "foo" })).toBe(
			kind !== "conflict",
		);
	},
);

function choiceSession() {
	const p = writableProject("p");
	const controls = vi.fn(async () => ({
		kind: "controls" as const,
		arguments: [
			{
				name: "count",
				editor: {
					kind: "single" as const,
					choices: [{ label: "A dozen", value: "12", parameters: [] }],
				},
			},
		],
	}));
	if (!p.graph.nodes[0]) throw Error("Missing source");
	const session: Remote = {
		...p,
		discovery: { ...p.discovery, controls },
		graph: {
			...p.graph,
			nodes: [
				{
					...p.graph.nodes[0],
					parameters: undefined,
					id: "b",
					name: "source",
				},
				{
					...p.graph.nodes[0],
					inputs: [
						{
							id: "self",
							role: "primary",
							required: true,
							type: "Table",
							binding: {
								kind: "connection",
								source: { nodeId: "b", portId: "out" },
							},
						},
					],
				},
			],
		},
	};
	return { session, controls, p };
}
it("keeps a denied live choices request idle until explicit retry", async () => {
	const { session, controls } = choiceSession();
	const deny = vi
		.fn()
		.mockResolvedValueOnce({ kind: "unavailable", message: "Denied" })
		.mockImplementation(controls);
	const current = {
		...session,
		discovery: { ...session.discovery, controls: deny },
	};
	const update = canvas(current);
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByText("Denied");
	update(current, true);
	update(current);
	await act(async () => {});
	expect(deny).toHaveBeenCalledTimes(1);
	fireEvent.click(
		screen.getByRole("button", { name: "Retry choices for table" }),
	);
	await screen.findByRole("combobox", { name: "count" });
	expect(deny).toHaveBeenCalledTimes(2);
});
it("resolves live choices on a shared card and commits the native value", async () => {
	const { session, controls, p } = choiceSession();
	canvas(session);
	expect(controls).not.toHaveBeenCalled();
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	const select = await screen.findByRole("combobox", { name: "count" });
	expect(select.textContent).toContain("A dozen");
	expect(controls).toHaveBeenCalledWith(
		{
			graphId: "p",
			revision: 1,
			context: {
				kind: "append",
				producer: { nodeId: "b", portId: "out" },
				configureNodeId: "a",
			},
			controls: { key: "take", feeds: [] },
		},
		expect.any(AbortSignal),
	);
	await act(async () => fireEvent.change(select, { target: { value: "12" } }));
	expect(p.writer.commitGraphEdit).toHaveBeenCalledWith(
		expect.objectContaining({
			commands: [
				expect.objectContaining({ kind: "configure", values: ["12"] }),
			],
		}),
	);
});

it("keeps working live choices when a sibling needs retry", async () => {
	const { session, controls, p } = choiceSession();
	const component = p.graph.nodes[0]?.parameters;
	if (!component) throw Error("Missing parameters");
	component.arguments.push({
		label: "offset",
		literal: true,
		choices: [],
		widget: "integer",
	});
	component.defaults.push("0");
	const first = await controls();
	const resolve = vi
		.fn()
		.mockResolvedValueOnce({
			...first,
			arguments: [
				...first.arguments,
				{ name: "offset", editor: null, message: "Offset failed" },
			],
		})
		.mockResolvedValueOnce({
			...first,
			arguments: [
				{ name: "count", editor: null, message: "Count failed" },
				{ ...first.arguments[0], name: "offset" },
			],
		})
		.mockImplementation(controls);
	canvas({
		...session,
		discovery: { ...session.discovery, controls: resolve },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByRole("combobox", { name: "count" });
	expect(screen.getByText(/Offset failed/)).toBeTruthy();
	expect(screen.getByRole("spinbutton", { name: "offset" })).toBeTruthy();
	fireEvent.click(
		screen.getByRole("button", { name: "Retry choices for table" }),
	);
	await act(async () => {});
	expect(resolve).toHaveBeenCalledTimes(2);
	expect(screen.queryByText(/Offset failed/)).toBeNull();
	expect(screen.getByRole("combobox", { name: "count" })).toBeTruthy();
	expect(screen.getByRole("combobox", { name: "offset" })).toBeTruthy();
	expect(screen.getByText(/Count failed/)).toBeTruthy();
});

it("hands keyboard focus to live choices after loading", async () => {
	const { session } = choiceSession();
	canvas(session);
	const load = screen.getByRole("button", { name: "Load choices for table" });
	load.focus();
	fireEvent.click(load);
	const choice = await screen.findByRole("combobox", { name: "count" });
	expect(document.activeElement === choice).toBe(true);
});

it("restores focus after a confirmed edit waits for fresh live choices", async () => {
	const { session, p, controls } = choiceSession();
	const response = await controls();
	let resolve!: (r: typeof response) => void;
	const pending = new Promise<typeof response>((done) => {
		resolve = done;
	});
	const reload = vi
		.fn()
		.mockResolvedValueOnce(response)
		.mockReturnValue(pending);
	const current = {
		...session,
		discovery: {
			...session.discovery,
			automaticControls: true,
			controls: reload,
		},
	};
	const update = canvas(current);
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	const select = await screen.findByRole("combobox", { name: "count" });
	const next = { ...current, graph: { ...current.graph, revision: 2 } };
	p.writer.commitGraphEdit.mockImplementationOnce(async () => {
		update(next);
		return {
			status: "committed",
			description: "Edit",
			affected: ["a"],
			revision: 2,
		};
	});
	select.focus();
	fireEvent.change(select, { target: { value: "12" } });
	await act(async () => {});
	expect(reload).toHaveBeenCalledTimes(2);
	await act(async () => resolve(response));
	expect(
		document.activeElement === screen.getByRole("combobox", { name: "count" }),
	).toBe(true);
});

it.each(["text", "wired", "date", "expression"])(
	"respects the %s encoding for live choices",
	async (mode) => {
		const { session, p } = choiceSession();
		const component = p.graph.nodes[0]?.parameters;
		if (!component) throw Error("Missing parameters");
		const wired = mode === "wired" || mode === "expression";
		const text = mode === "text" || mode === "wired";
		const token = JSON.stringify("SKU");
		Object.assign(component.arguments[0] ?? {}, {
			widget: mode === "date" ? "date" : "string",
			editor: text ? "text" : "expression",
			feeds: wired ? ["source"] : [],
			choices: wired ? ["source"] : [],
		});
		component.defaults[0] = wired
			? "source"
			: text
				? JSON.stringify("Units")
				: "2026-01-01";
		const controls = vi.fn().mockResolvedValue({
			kind: "controls",
			arguments: [
				{
					name: "count",
					editor: {
						kind: "single",
						choices: [
							{
								label: "SKU",
								value: text
									? token
									: mode === "date"
										? "(Date.new 2026 1 1)"
										: "'SKU'",
								parameters: [],
							},
							{
								label: "Units",
								value: JSON.stringify("Units"),
								parameters: [],
							},
						],
					},
				},
			],
		});
		canvas({ ...session, discovery: { ...session.discovery, controls } });
		await act(async () =>
			fireEvent.click(
				screen.getByRole("button", { name: "Load choices for table" }),
			),
		);
		if (!text) {
			expect(screen.queryByRole("option", { name: "SKU" })).toBeNull();
			return;
		}
		const select = screen.getByRole("combobox", {
			name: "count",
		}) as HTMLSelectElement;
		expect(select.value).toBe(component.defaults[0]);
		await act(async () =>
			fireEvent.change(select, { target: { value: token } }),
		);
		expect(p.writer.commitGraphEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				commands: [expect.objectContaining({ values: [token] })],
			}),
		);
	},
);

it.each(["reload", "conflict", "failure", "success"])(
	"refreshes focused live choices through %s without a graph edit",
	async (mode) => {
		const { session, controls } = choiceSession();
		let version = "ready:1";
		let notify = () => {};
		const watch = {
			read: () => version,
			subscribe: (f: () => void) => {
				notify = f;
				return () => {};
			},
		};
		const next = await controls();
		const option = next.arguments[0]?.editor.choices[0];
		if (!option) throw Error("Missing option");
		option.label = "Updated";
		let finish!: (v: typeof next) => void;
		const delayed = new Promise<typeof next>((done) => {
			finish = done;
		});
		const load = vi.fn().mockImplementationOnce(controls);
		if (mode === "reload")
			load.mockResolvedValueOnce({
				kind: "unavailable",
				message: "Suggestions are reloading.",
			});
		if (mode === "conflict") load.mockResolvedValueOnce({ kind: "conflict" });
		if (mode === "failure") load.mockRejectedValueOnce(Error("interrupted"));
		load.mockReturnValue(delayed);
		canvas({
			...session,
			discovery: {
				...session.discovery,
				automaticControls: true,
				controlUpdates: watch,
				controls: load,
			},
		});
		expect(load).not.toHaveBeenCalled();
		fireEvent.click(
			screen.getByRole("button", { name: "Load choices for table" }),
		);
		await screen.findByRole("option", { name: "A dozen" });
		const focused = screen.getByRole("combobox", { name: "count" });
		focused.focus();
		if (mode !== "success") {
			await act(async () => {
				version = "loading:1";
				notify();
			});
			expect(document.activeElement === focused).toBe(true);
			expect(screen.queryByRole("option", { name: "A dozen" })).toBeNull();
			fireEvent.change(focused, { target: { value: "12" } });
			expect(session.writer?.commitGraphEdit).not.toHaveBeenCalled();
		}
		await act(async () => {
			version = "ready:2";
			notify();
		});
		expect(load).toHaveBeenCalledTimes(mode === "success" ? 2 : 3);
		expect(document.activeElement === focused).toBe(true);
		expect(screen.queryByRole("option", { name: "A dozen" })).toBeNull();
		await act(async () => finish(next));
		expect(document.activeElement === focused).toBe(true);
		expect(screen.getByRole("option", { name: "Updated" })).toBeTruthy();
	},
);
it("discarding a draft cancels its live choices request before the next card", async () => {
	const { session, p, controls } = choiceSession();
	const op = p.graph.nodes[0]?.parameters;
	if (!op) throw Error("Missing parameters");
	op.defaults[0] = "";
	const load = vi
		.fn()
		.mockImplementationOnce(() => new Promise(() => {}))
		.mockImplementation(controls);
	canvas({
		...session,
		discovery: {
			...session.discovery,
			automaticControls: true,
			controls: load,
		},
	});
	fireEvent.click(screen.getByRole("button", { name: "Add step from source" }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Take · from source" }),
	);
	const discard = await screen.findByRole("button", { name: /Discard/ });
	expect(load).toHaveBeenCalledOnce();
	fireEvent.click(discard);
	expect(load.mock.calls[0]?.[1]?.aborted).toBe(true);
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByRole("combobox", { name: "count" });
});

it("loads live choices automatically only for the newly confirmed card", async () => {
	const { session, p, controls } = choiceSession();
	const source = session.graph.nodes[0];
	const confirmed = session.graph.nodes[1];
	if (!source || !confirmed) throw Error("Missing nodes");
	const discovery = { ...session.discovery, automaticControls: true, controls };
	const initial = {
		...session,
		discovery,
		graph: { ...session.graph, nodes: [source] },
	};
	const update = canvas(initial);
	p.writer.commitGraphEdit.mockImplementationOnce(async () => {
		update({ ...session, discovery, graph: { ...session.graph, revision: 2 } });
		return {
			status: "committed",
			description: "Create",
			affected: ["a"],
			revision: 2,
		};
	});
	fireEvent.click(screen.getByRole("button", { name: "Add step from source" }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Take · from source" }),
	);
	await screen.findByRole("option", { name: "A dozen" });
	expect(controls).toHaveBeenCalledWith(
		expect.objectContaining({
			revision: 2,
			context: expect.objectContaining({ configureNodeId: "a" }),
		}),
		expect.any(AbortSignal),
	);
});

it("uses the receiver for live choices subscription methods", () => {
	const { session } = choiceSession();
	const updates = {
		read() {
			expect(this === updates).toBe(true);
			return "v";
		},
		subscribe() {
			expect(this === updates).toBe(true);
			return () => {};
		},
	};
	canvas({
		...session,
		discovery: { ...session.discovery, controlUpdates: updates },
	});
});
it("gives recovery advice instead of retrying obsolete live choices", async () => {
	const { session } = choiceSession();
	canvas({
		...session,
		discovery: {
			...session.discovery,
			controls: async () => ({
				kind: "unavailable",
				retryable: false,
				message: "Reopen the project.",
			}),
		},
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByText("Reopen the project.");
	expect(
		screen.queryByRole("button", { name: "Retry choices for table" }),
	).toBeNull();
});

it("keeps live choices alongside compatible prefixed outputs on focus", async () => {
	const { session, p } = choiceSession();
	const a = p.graph.nodes[0]?.parameters?.arguments[0];
	if (!a) throw Error("Missing argument");
	Object.assign(a, {
		type: "Table",
		outputChoicePrefix: "@",
		editor: "expression",
		widget: "expression",
		choices: [],
	});
	canvas(session);
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByRole("option", { name: "A dozen" });
	const select = screen.getByRole("combobox", { name: "count" });
	act(() => select.focus());
	expect(screen.getByRole("option", { name: "@source" })).toBeTruthy();
	expect(screen.getByRole("option", { name: "A dozen" })).toBeTruthy();
	await act(async () => fireEvent.change(select, { target: { value: "12" } }));
	expect(p.writer.commitGraphEdit).toHaveBeenCalledWith(
		expect.objectContaining({
			commands: [
				expect.objectContaining({ kind: "configure", values: ["12"] }),
			],
		}),
	);
});
it("keeps connection guidance on focus when no outputs are available", () => {
	const { session, p } = choiceSession();
	const a = p.graph.nodes[0]?.parameters?.arguments[0];
	if (!a) throw Error("Missing argument");
	Object.assign(a, {
		editor: "feed",
		literal: false,
		choices: [],
		widget: undefined,
	});
	canvas(session);
	const select = screen.getByRole("combobox", { name: "count" });
	expect(select.textContent).toContain("Connect an output");
	act(() => select.focus());
	expect(select.textContent).toContain("Connect an output");
});

it.each([true, false])(
	"retains multiline text when a saved choice disappears (editor removed %s)",
	async (removed) => {
		const { session, p, controls } = choiceSession();
		const op = p.graph.nodes[0]?.parameters;
		if (!op) throw Error("Missing parameters");
		const saved = "first\nsecond";
		op.defaults[0] = saved;
		Object.assign(op.arguments[0] ?? {}, {
			widget: "expression",
			editor: "expression",
			literal: true,
			choices: [],
		});
		const initial = await controls();
		Object.assign(initial.arguments[0]?.editor.choices[0] ?? {}, {
			value: saved,
			label: "Original",
		});
		controls.mockResolvedValueOnce(initial);
		if (removed)
			controls.mockResolvedValueOnce({ kind: "controls", arguments: [] });
		let version = "1";
		let notify = () => {};
		canvas({
			...session,
			discovery: {
				...session.discovery,
				automaticControls: true,
				controlUpdates: {
					read: () => version,
					subscribe(f) {
						notify = f;
						return () => {};
					},
				},
			},
		});
		fireEvent.click(
			screen.getByRole("button", { name: "Load choices for table" }),
		);
		await screen.findByRole("option", { name: "Original" });
		await act(async () => {
			version = "2";
			notify();
		});
		expect(screen.getByText("first second").textContent).toBe(saved);
		expect(screen.getByText("Saved choice no longer available.")).toBeTruthy();
		if (removed) {
			expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
			return;
		}
		expect(screen.getByRole("option", { name: "A dozen" })).toBeTruthy();
		await act(async () =>
			fireEvent.change(screen.getByRole("combobox", { name: "count" }), {
				target: { value: "12" },
			}),
		);
		expect(p.writer.commitGraphEdit).toHaveBeenCalledWith(
			expect.objectContaining({
				commands: [expect.objectContaining({ values: ["12"] })],
			}),
		);
	},
);

it.each([true, false])(
	"flags a draft choice removed on the first confirmed refresh (automatic %s)",
	async (automatic) => {
		const { session, p, controls } = choiceSession();
		const source = session.graph.nodes[0];
		const confirmed = session.graph.nodes[1];
		const op = p.graph.nodes[0]?.parameters;
		if (!source || !confirmed || !op) throw Error("Missing card");
		op.defaults[0] = "";
		const initial = await controls();
		controls
			.mockResolvedValueOnce(initial)
			.mockResolvedValue({ kind: "controls", arguments: [] });
		const discovery = {
			...session.discovery,
			automaticControls: automatic,
			controls,
		};
		const loadChoices = async () => {
			if (!automatic)
				await act(async () =>
					fireEvent.click(screen.getByText("Load choices")),
				);
		};
		const update = canvas({
			...session,
			discovery,
			graph: { ...session.graph, nodes: [source] },
		});
		p.writer.commitGraphEdit.mockImplementationOnce(async () => {
			update({
				...session,
				discovery,
				graph: {
					...session.graph,
					revision: 2,
					nodes: [
						source,
						{ ...confirmed, parameters: { ...op, defaults: ["12"] } },
					],
				},
			});
			return {
				status: "committed",
				description: "Create",
				affected: ["a"],
				revision: 2,
			};
		});
		fireEvent.click(
			screen.getByRole("button", { name: "Add step from source" }),
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Take · from source" }),
		);
		await screen.findByRole("button", { name: /^Discard/ });
		await loadChoices();
		const option = await screen.findByRole("option", { name: "A dozen" });
		await act(async () =>
			fireEvent.change(option.closest("select") as HTMLSelectElement, {
				target: { value: "12" },
			}),
		);
		expect(p.writer.commitGraphEdit).toHaveBeenCalledOnce();
		await loadChoices();
		expect(screen.getByText("Saved choice no longer available.")).toBeTruthy();
		expect(controls).toHaveBeenCalledWith(
			expect.objectContaining({
				controls: expect.objectContaining({ draftName: expect.any(String) }),
			}),
			expect.any(AbortSignal),
		);
	},
);

it("lists a wide table's live choices only while their control is open", async () => {
	const { session } = choiceSession();
	const choices = Array.from({ length: 150 }, (_, i) => ({
		label: "Column " + i,
		value: String(i),
		parameters: [],
	}));
	canvas({
		...session,
		discovery: {
			...session.discovery,
			controls: async () => ({
				kind: "controls",
				arguments: [{ name: "count", editor: { kind: "single", choices } }],
			}),
		},
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	const select = await screen.findByRole<HTMLSelectElement>("combobox", {
		name: "count",
	});
	fireEvent.blur(select);
	expect(select.value).toBe("10");
	expect(select.selectedOptions[0]?.textContent).toBe("Column 10");
	expect(select.options.length).toBe(2);
	fireEvent.focus(select);
	expect(select.options.length).toBe(151);
	expect(select.value).toBe("10");
});

it("asks again for live choices after a conflict without a new generation", async () => {
	const { session, controls } = choiceSession();
	const load = vi
		.fn()
		.mockResolvedValueOnce({ kind: "conflict" })
		.mockImplementation(controls);
	canvas({
		...session,
		discovery: { ...session.discovery, controls: load },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await act(async () => {});
	expect(screen.queryByText("Could not load choices.")).toBeNull();
	await screen.findByRole("combobox", { name: "count" }, { timeout: 3000 });
	expect(load).toHaveBeenCalledTimes(2);
});

it("offers no retry for a live choices message that cannot change", async () => {
	const { session } = choiceSession();
	canvas({
		...session,
		discovery: {
			...session.discovery,
			controls: async () => ({
				kind: "controls",
				arguments: [
					{
						name: "count",
						editor: null,
						message: "Too many choices",
						retryable: false,
					},
				],
			}),
		},
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByText(/Too many choices/);
	expect(
		screen.queryByRole("button", { name: /choices for table/ }),
	).toBeNull();
});

it("closes a wide live list when focus moves away during an edit", async () => {
	const labels = new Map(
		Array.from({ length: 150 }, (_, i) => [String(i), "Column " + i]),
	);
	const widget = (disabled: boolean, value: string) => (
		<>
			<ArgumentWidget
				argument={{
					label: "count",
					literal: true,
					choices: [...labels.keys()],
				}}
				labels={labels}
				existing
				value={value}
				disabled={disabled}
				commit={() => {}}
				cancel={() => {}}
			/>
			<button type="button">Elsewhere</button>
		</>
	);
	const { rerender } = render(widget(false, "1"));
	const select = screen.getByRole<HTMLSelectElement>("combobox");
	act(() => select.focus());
	fireEvent.change(select, { target: { value: "2" } });
	rerender(widget(true, "1"));
	// Browsers can move focus off a disabled control without a blur event.
	const quiet = (e: Event) => e.stopImmediatePropagation();
	window.addEventListener("focusout", quiet, true);
	screen.getByText("Elsewhere").focus();
	window.removeEventListener("focusout", quiet, true);
	expect(select.options.length).toBe(151);
	rerender(widget(false, "2"));
	expect(select.options.length).toBe(2);
});

it("keeps labels distinct for outputs named like the placeholder", () => {
	render(
		<ArgumentWidget
			argument={{
				label: "right",
				editor: "feed",
				choices: ["Connect an output", "\\Connect an output"],
			}}
			value=""
			disabled={false}
			commit={() => {}}
			cancel={() => {}}
		/>,
	);
	const labels = screen.getAllByRole("option").map((o) => o.textContent);
	expect(new Set(labels).size).toBe(3);
});

it("asks a backend for live choices as a method of its discovery", async () => {
	const { session, controls } = choiceSession();
	const discovery = {
		...session.discovery,
		answer: controls,
		controls() {
			return this.answer();
		},
	};
	canvas({ ...session, discovery });
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByRole("combobox", { name: "count" });
});

it("drops earlier live choices when a retry says there are too many", async () => {
	const { session, controls } = choiceSession();
	const [count] = (await controls()).arguments;
	const load = vi
		.fn()
		.mockResolvedValueOnce({
			kind: "controls",
			arguments: [count, { name: "other", editor: null, message: "Broken" }],
		})
		.mockResolvedValue({
			kind: "controls",
			arguments: [
				{
					name: "count",
					editor: null,
					message: "Too many choices",
					retryable: false,
				},
			],
		});
	canvas({ ...session, discovery: { ...session.discovery, controls: load } });
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	await screen.findByRole("combobox", { name: "count" });
	fireEvent.click(
		screen.getByRole("button", { name: "Retry choices for table" }),
	);
	await screen.findByText(/Too many choices/);
	expect(screen.queryByRole("combobox", { name: "count" })).toBeNull();
});

it("commits only a selected CSV from the shared argument editor", async () => {
	const { session, p } = choiceSession();
	const a = p.graph.nodes[0]?.parameters?.arguments[0];
	if (!a) throw Error("Missing argument");
	Object.assign(a, {
		file: { accept: ".csv", name: "old.csv" },
		editor: "expression",
		widget: "expression",
	});
	canvas(session);
	const input = screen.getByLabelText("Replace CSV for count");
	expect(input.getAttribute("accept")).toBe(".csv");
	expect(screen.getByText("old.csv")).toBeTruthy();
	expect(screen.getByText("Replace CSV")).toBeTruthy();
	expect(screen.getByLabelText("count").closest("details")?.open).toBe(false);
	fireEvent.change(input, { target: { files: [] } });
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
	const file = new File(["SKU,Units\nA,12"], "orders.csv");
	await act(async () => fireEvent.change(input, { target: { files: [file] } }));
	expect(p.writer.commitGraphEdit).toHaveBeenCalledWith(
		expect.objectContaining({ attachment: { index: 0, file } }),
	);
});

it("a rejected file expression does not display the old filename", async () => {
	const { session, p } = choiceSession();
	const a = p.graph.nodes[0]?.parameters?.arguments[0];
	if (!a) throw Error("Missing argument");
	Object.assign(a, {
		file: { accept: ".csv", name: "old.csv" },
		editor: "expression",
		widget: "expression",
		literal: true,
	});
	p.writer.commitGraphEdit.mockRejectedValueOnce(Error("Bad expression"));
	canvas(session);
	fireEvent.click(screen.getByText("Expression"));
	const input = screen.getByLabelText("count");
	fireEvent.change(input, { target: { value: "other" } });
	fireEvent.blur(input);
	await screen.findByText("Bad expression");
	expect(screen.getByLabelText("count")).toBe(input);
	expect(screen.queryByText("old.csv")).toBeNull();
});

it("Escape cancels a rejected CSV replacement from the chooser", async () => {
	const { session, p } = choiceSession();
	const a = p.graph.nodes[0]?.parameters?.arguments[0];
	if (!a) throw Error("Missing argument");
	Object.assign(a, {
		file: { accept: ".csv", name: "old.csv" },
		editor: "expression",
		widget: "expression",
	});
	p.writer.commitGraphEdit.mockRejectedValueOnce(Error("Bad CSV"));
	canvas(session);
	const input = screen.getByLabelText("Replace CSV for count");
	fireEvent.change(input, {
		target: { files: [new File(["bad"], "broken.csv")] },
	});
	await screen.findByText("Bad CSV");
	expect(screen.getByText("broken.csv")).toBeTruthy();
	fireEvent.keyDown(input, { key: "Escape" });
	expect(screen.queryByText("Bad CSV")).toBeNull();
	expect(screen.getByText("old.csv")).toBeTruthy();
	expect(p.writer.commitGraphEdit).toHaveBeenCalledTimes(1);
});

it("the file editor stays focused when a confirmed expression replaces a copy", () => {
	const { session, p } = choiceSession();
	const a = p.graph.nodes[0]?.parameters?.arguments[0];
	if (!a) throw Error("Missing argument");
	Object.assign(a, {
		file: { accept: ".csv", name: "old.csv" },
		editor: "expression",
		widget: "expression",
		literal: true,
	});
	const update = canvas(session);
	fireEvent.click(screen.getByText("Expression"));
	const input = screen.getByLabelText("count");
	act(() => input.focus());
	Object.assign(a, { file: { accept: ".csv" } });
	update({
		...session,
		graph: { ...session.graph, revision: session.graph.revision + 1 },
	});
	expect(screen.queryByText("old.csv")).toBeNull();
	expect(document.activeElement === screen.getByLabelText("count")).toBe(true);
});

it("Escape preserves a pending sibling edit when cancelling the rejected CSV", async () => {
	const { session, p } = choiceSession();
	const op = p.graph.nodes[0]?.parameters;
	const a = op?.arguments[0];
	if (!a || !op) throw Error("Missing argument");
	op.arguments.push({ ...a, label: "limit" });
	op.defaults.push("5");
	Object.assign(a, {
		file: { accept: ".csv", name: "old.csv" },
		editor: "expression",
		widget: "expression",
	});
	p.writer.commitGraphEdit
		.mockRejectedValueOnce(Error("Invalid limit"))
		.mockRejectedValueOnce(Error("Bad CSV"));
	canvas(session);
	const limit = screen.getByLabelText("limit");
	fireEvent.change(limit, { target: { value: "17" } });
	fireEvent.blur(limit);
	await screen.findByText("Invalid limit");
	const input = screen.getByLabelText("Replace CSV for count");
	fireEvent.change(input, {
		target: { files: [new File(["bad"], "broken.csv")] },
	});
	await screen.findByText("Bad CSV");
	fireEvent.keyDown(input, { key: "Escape" });
	expect(screen.queryByText("Bad CSV")).toBeNull();
	expect(screen.getByText("old.csv")).toBeTruthy();
	expect((screen.getByLabelText("limit") as HTMLInputElement).value).toBe("17");
	expect(
		screen.getByText("Other argument changes have not been applied."),
	).toBeTruthy();
	fireEvent.keyDown(screen.getByLabelText("limit"), { key: "Escape" });
	expect((screen.getByLabelText("limit") as HTMLInputElement).value).toBe("5");
	expect(p.writer.commitGraphEdit).toHaveBeenCalledTimes(2);
});

function nestedCard(value = "old", optional = false) {
	const { session, p } = choiceSession();
	const op = p.graph.nodes[0]?.parameters;
	if (!op?.arguments[0]) throw Error("Missing argument");
	Object.assign(op.arguments[0], {
		editor: "expression",
		widget: "expression",
	});
	Object.assign(op.arguments[0], { optional });
	op.defaults[0] = value;
	op.arguments.push({
		label: "offset",
		literal: true,
		widget: "integer",
		choices: [],
	});
	op.defaults.push("3");

	const controls = vi.fn().mockResolvedValue({
		kind: "controls",
		arguments: [
			{
				name: "count",
				editor: {
					kind: "single",
					choices: [
						{
							label: "..Greater",
							value: "..Greater",
							parameters: [
								{
									name: "than",
									editor: {
										kind: "single",
										choices: [
											{ value: "0", label: "<Number Value>", parameters: [] },
										],
									},
								},
							],
						},
					],
				},
			},
		],
	});
	let notify = () => {};
	let version = "1";
	const controlUpdates = {
		read: () => version,
		subscribe: (listener: () => void) => {
			notify = listener;
			return () => {};
		},
	};
	const current = {
		...session,
		discovery: {
			...session.discovery,
			controlUpdates,
			automaticControls: true,
			controls,
			argumentForm: conditions,
		},
		graph: {
			...session.graph,
			capabilities: { ...session.graph.capabilities, connect: true },
		},
	};
	const update = canvas(current, true);
	return {
		current,
		update,
		controls,
		p,
		refresh: (v: string) =>
			act(async () => {
				version = v;
				notify();
			}),
	};
}
it("a nested condition stages operands, cancels with Escape and writes a single complete edit", async () => {
	const { p, refresh } = nestedCard();
	fireEvent.click(
		screen.getByRole("button", { name: "Load choices for table" }),
	);
	const selector = await screen.findByLabelText("count condition");
	fireEvent.change(selector, { target: { value: "..Greater" } });
	const input = screen.getByLabelText("count than");
	fireEvent.change(input, { target: { value: "12" } });
	fireEvent.keyDown(input, { key: "Escape" });
	expect((selector as HTMLSelectElement).value).toBe("");
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
	fireEvent.change(selector, { target: { value: "..Greater" } });
	fireEvent.change(screen.getByLabelText("count than"), {
		target: { value: "0" },
	});
	await refresh("2");
	expect((screen.getByLabelText("count than") as HTMLInputElement).value).toBe(
		"0",
	);
	await act(async () =>
		fireEvent.click(screen.getByRole("button", { name: "Apply count" })),
	);
	expect(p.writer.commitGraphEdit).toHaveBeenCalledTimes(1);
	expect(p.writer.commitGraphEdit).toHaveBeenCalledWith(
		expect.objectContaining({
			commands: [expect.objectContaining({ values: ["(..Greater 0)", "3"] })],
		}),
	);
	expect(
		document.activeElement === screen.getByLabelText("count condition"),
	).toBe(true);
});
it("nested condition survives reload and unrelated choices changing", async () => {
	const { controls, refresh, p } = nestedCard();
	fireEvent.click(screen.getByText("Load choices"));
	const selector = await screen.findByLabelText("count condition");
	fireEvent.change(selector, { target: { value: "..Greater" } });
	fireEvent.change(screen.getByLabelText("count than"), {
		target: { value: "12" },
	});
	const fresh = await controls();
	fresh.arguments[0].editor.choices[0].parameters[0].editor.choices.push({
		label: "Price",
		value: "(..Name 'Price')",
		parameters: [],
	});
	controls
		.mockResolvedValueOnce({
			kind: "unavailable",
			message: "Suggestions are reloading.",
		})
		.mockResolvedValueOnce(fresh);
	await refresh("loading:2");
	expect((screen.getByLabelText("count than") as HTMLInputElement).value).toBe(
		"12",
	);
	fireEvent.click(screen.getByText("Apply"));
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
	await refresh("ready:3");
	expect((screen.getByLabelText("count than") as HTMLInputElement).value).toBe(
		"12",
	);
	expect(screen.getByText("Price")).toBeTruthy();
});
it("nested condition protects a pending operand from sibling edits", async () => {
	nestedCard();
	fireEvent.click(screen.getByText("Load choices"));
	fireEvent.change(await screen.findByLabelText("count condition"), {
		target: { value: "..Greater" },
	});
	expect((screen.getByLabelText("offset") as HTMLInputElement).disabled).toBe(
		true,
	);
	fireEvent.keyDown(screen.getByLabelText("count condition"), {
		key: "Escape",
	});
	expect((screen.getByLabelText("offset") as HTMLInputElement).disabled).toBe(
		false,
	);
});
it("nested condition Escape cancels a rejected Apply", async () => {
	const { p } = nestedCard();
	p.writer.commitGraphEdit.mockRejectedValueOnce(Error("Condition rejected"));
	fireEvent.click(screen.getByText("Load choices"));
	fireEvent.change(await screen.findByLabelText("count condition"), {
		target: { value: "..Greater" },
	});
	fireEvent.change(screen.getByRole("spinbutton", { name: /than$/ }), {
		target: { value: "12" },
	});
	fireEvent.click(screen.getByText("Apply"));
	await screen.findByText("Condition rejected");
	fireEvent.keyDown(screen.getByLabelText("count condition"), {
		key: "Escape",
	});
	expect(screen.queryByText("Condition rejected")).toBeNull();
	expect((screen.getByLabelText("count") as HTMLInputElement).value).toBe(
		"old",
	);
});
it("nested condition keeps a typed expression while metadata arrives", async () => {
	nestedCard("");
	const input = screen.getByLabelText("count");
	act(() => input.focus());
	fireEvent.change(input, { target: { value: "typed" } });
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByLabelText("count condition");
	expect(screen.getByLabelText("count") === input).toBe(true);
	expect(input.closest("details")?.open).toBe(true);
	expect(document.activeElement === input).toBe(true);
	expect((input as HTMLInputElement).value).toBe("typed");
});
it("nested condition flags a missing saved column without overwriting it", async () => {
	const value = "(..Greater (..Name 'Price'))";
	const { controls, refresh, p } = nestedCard(value);
	const initial = structuredClone(await controls());
	initial.arguments[0].editor.choices[0].parameters[0].editor.choices.push({
		label: "Price",
		value: "(..Name 'Price')",
		parameters: [],
	});
	controls.mockResolvedValueOnce(initial);
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByText("Price");
	await refresh("ready:3");
	expect(screen.getByText("Saved condition no longer available.")).toBeTruthy();
	expect((screen.getByLabelText("count") as HTMLInputElement).value).toBe(
		value,
	);
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
});

it("nested condition Escape returns an empty optional argument to the add menu", async () => {
	nestedCard("", true);
	await act(async () => fireEvent.click(screen.getByText("Load choices")));
	const add = screen.getByRole("button", { name: "Add argument to table" });
	fireEvent.click(add);
	fireEvent.click(screen.getByRole("button", { name: "count" }));
	const select = await screen.findByLabelText("count condition");
	fireEvent.keyDown(select, { key: "Escape" });
	expect(screen.queryByLabelText("count condition")).toBeNull();
	expect(
		document.activeElement ===
			screen.getByRole("button", { name: "Add argument to table" }),
	).toBe(true);
});
it("nested condition blocks same-key Retry until updated choices settle", async () => {
	const { controls, p } = nestedCard();
	const first = structuredClone(await controls());
	first.arguments.push({ name: "offset", editor: null, message: "Try again" });
	let finish!: (v: unknown) => void;
	const delayed = new Promise((resolve) => {
		finish = resolve;
	});
	controls.mockResolvedValueOnce(first).mockReturnValueOnce(delayed);
	fireEvent.click(screen.getByText("Load choices"));
	fireEvent.change(await screen.findByLabelText("count condition"), {
		target: { value: "..Greater" },
	});
	fireEvent.change(screen.getByLabelText("count than"), {
		target: { value: "7" },
	});
	fireEvent.click(
		screen.getByRole("button", { name: "Retry choices for table" }),
	);
	fireEvent.click(screen.getByText("Apply"));
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
	await act(async () =>
		finish({ kind: "controls", arguments: first.arguments.slice(0, 1) }),
	);
	expect((screen.getByText("Apply") as HTMLButtonElement).disabled).toBe(false);
});
it("nested condition marks missing saved columns on first load", async () => {
	const { p } = nestedCard("(..Greater (..Name 'Old Price'))");
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByLabelText("count condition");
	expect(
		screen.queryByText("Saved condition no longer available."),
	).toBeTruthy();
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
});
it("nested condition Escape retains an unrelated rejected argument", async () => {
	const { p } = nestedCard();
	p.writer.commitGraphEdit
		.mockRejectedValueOnce(Error("Invalid offset"))
		.mockRejectedValueOnce(Error("Invalid comparison"));
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByLabelText("count condition");
	const offset = screen.getByLabelText("offset");
	fireEvent.change(offset, { target: { value: "7" } });
	fireEvent.blur(offset);
	await screen.findByText("Invalid offset");
	fireEvent.change(screen.getByLabelText("count condition"), {
		target: { value: "..Greater" },
	});
	fireEvent.change(screen.getByLabelText("count than"), {
		target: { value: "12" },
	});
	fireEvent.click(screen.getByText("Apply"));
	await screen.findByText("Invalid comparison");
	fireEvent.keyDown(screen.getByLabelText("count condition"), {
		key: "Escape",
	});
	expect(screen.queryByText("Invalid comparison")).toBeNull();
	expect((screen.getByLabelText("count") as HTMLInputElement).value).toBe(
		"old",
	);
	expect((offset as HTMLInputElement).value).toBe("7");
});
it("nested condition leaves expression errors visible after blur", async () => {
	nestedCard("(..Greater 10)");
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByLabelText("count condition");
	fireEvent.click(screen.getByText("Other choices and expression"));
	const input = screen.getByLabelText("count");
	act(() => input.focus());
	fireEvent.change(input, { target: { value: "" } });
	act(() => input.blur());
	expect(
		screen.getByText("Enter a valid value.").closest("details")?.open,
	).toBe(true);
});
it("nested condition locks connected wires until cancelled", async () => {
	nestedCard();
	const move = screen.getByRole("button", {
		name: "Move source connection to table self",
	}) as HTMLButtonElement;
	expect(move.disabled).toBe(false);
	fireEvent.click(screen.getByText("Load choices"));
	fireEvent.change(await screen.findByLabelText("count condition"), {
		target: { value: "..Greater" },
	});
	expect(move.disabled).toBe(true);
	const add = screen.getByRole("button", { name: "Add step from source" });
	expect(add.title).toBe("Apply or cancel the open condition first.");
	fireEvent.click(move);
	expect(screen.queryByRole("dialog")).toBeNull();
	fireEvent.click(screen.getByLabelText("Cancel count"));
	expect(move.disabled).toBe(false);
	expect(add.title).toBe("Drag to an input or click to browse");
});

it("nested condition warns on reopen when the lookup has no keys without offering an empty picker", async () => {
	const saved = "[(..Equals 'SKU' 'Old key')]";
	const { controls, p } = nestedCard(saved);
	controls.mockResolvedValueOnce({
		kind: "controls",
		arguments: [
			{
				name: "count",
				editor: {
					kind: "list",
					itemDefault: "",
					item: {
						kind: "single",
						choices: [
							{
								label: "Equals",
								value: "..Equals",
								parameters: ["left", "right"].map((name) => ({
									name,
									editor: {
										kind: "single",
										choices:
											name === "left"
												? [{ label: "SKU", value: "'SKU'", parameters: [] }]
												: [],
									},
								})),
							},
						],
					},
				},
			},
		],
	});
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByText("Saved condition no longer available.");
	expect(screen.queryByLabelText("count condition")).toBeNull();
	expect((screen.getByLabelText("count") as HTMLInputElement).value).toBe(
		saved,
	);
	expect(p.writer.commitGraphEdit).not.toHaveBeenCalled();
});

it("nested condition can still be cancelled when its card loses its method", async () => {
	const { current, update } = nestedCard();
	fireEvent.click(screen.getByText("Load choices"));
	fireEvent.change(await screen.findByLabelText("count condition"), {
		target: { value: "..Greater" },
	});
	const add = () =>
		screen.getByRole<HTMLButtonElement>("button", {
			name: "Add step from source",
		});
	expect(add().disabled).toBe(true);
	update({
		...current,
		graph: {
			...current.graph,
			nodes: current.graph.nodes.map((n) => ({ ...n, parameters: undefined })),
		},
	});
	expect(screen.queryByLabelText("count condition")).toBeNull();
	expect(add().disabled).toBe(true);
	// The method can come back, and with it the unfinished condition.
	update(current);
	expect(
		screen.getByLabelText<HTMLSelectElement>("count condition").value,
	).toBe("..Greater");
	update({
		...current,
		graph: {
			...current.graph,
			nodes: current.graph.nodes.map((n) => ({ ...n, parameters: undefined })),
		},
	});
	fireEvent.click(screen.getByRole("button", { name: "Cancel count" }));
	expect(add().disabled).toBe(false);
});

it("nested condition says when it would replace an expression it cannot show", async () => {
	nestedCard("(..Greater 10 20)");
	fireEvent.click(screen.getByText("Load choices"));
	const selector = await screen.findByLabelText("count condition");
	const warning = "Applying replaces the current expression.";
	expect(screen.queryByText(warning)).toBeNull();
	fireEvent.change(selector, { target: { value: "..Greater" } });
	expect(screen.getByText(warning)).toBeTruthy();
	fireEvent.click(screen.getByLabelText("Cancel count"));
	expect(screen.queryByText(warning)).toBeNull();
});

it("nested condition lists a wide table's columns only while their control is open", async () => {
	const { controls } = nestedCard("(..Greater (..Name 'Column 7'))");
	const wide = await controls();
	wide.arguments[0].editor.choices[0].parameters[0].editor.choices.push(
		...Array.from({ length: 150 }, (_, i) => ({
			label: "Column " + i,
			value: "(..Name 'Column " + i + "')",
			parameters: [],
		})),
	);
	fireEvent.click(screen.getByText("Load choices"));
	const source =
		await screen.findByLabelText<HTMLSelectElement>("count than source");
	expect(source.selectedOptions[0]?.textContent).toBe("Column 7");
	expect(source.options.length).toBe(2);
	fireEvent.focus(source);
	expect(source.options.length).toBe(151);
	expect(source.selectedOptions[0]?.textContent).toBe("Column 7");
	fireEvent.blur(source);
	expect(source.options.length).toBe(2);
});

it("nested condition keeps another card's draft until it is applied or cancelled", async () => {
	nestedCard("");
	fireEvent.click(screen.getByText("Load choices"));
	await screen.findByLabelText("count condition");
	fireEvent.click(screen.getByRole("button", { name: "Add step from source" }));
	fireEvent.click(
		await screen.findByRole("button", { name: "Take · from source" }),
	);
	const discard = await screen.findByRole<HTMLButtonElement>("button", {
		name: /^Discard/,
	});
	expect(discard.disabled).toBe(false);
	const [saved] = screen.getAllByLabelText("count condition");
	if (!saved) throw Error("Missing condition");
	fireEvent.change(saved, { target: { value: "..Greater" } });
	expect(discard.disabled).toBe(true);
	fireEvent.click(screen.getByLabelText("Cancel count"));
	expect(discard.disabled).toBe(false);
});

it("nested condition does not claim to replace a condition it can show when a refresh fails", async () => {
	const { controls, refresh } = nestedCard("(..Greater 10)");
	fireEvent.click(screen.getByText("Load choices"));
	fireEvent.change(await screen.findByLabelText("count than"), {
		target: { value: "12" },
	});
	controls.mockResolvedValue({
		kind: "controls",
		arguments: [{ name: "count", editor: null, message: "Engine busy" }],
	});
	await refresh("2");
	expect(screen.getByText(/Engine busy/)).toBeTruthy();
	expect(screen.getByLabelText<HTMLInputElement>("count than").value).toBe(
		"12",
	);
	expect(
		screen.queryByText("Applying replaces the current expression."),
	).toBeNull();
});
