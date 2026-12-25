import type { expect as Expect, Locator, Page } from "@playwright/test";
import { ensoDouble, tripsSource } from "../src/test/enso-double";
import { projectFile, replaceProject } from "./menus";
import type { StudioName } from "./session-suite";

/** Starting workflows. Each project writes them in its own form. */
export type Workflow = "empty" | "table" | "stream" | "full";

/** Names and values that differ between projects. Never behaviour. */
export interface Studio {
	readonly name: StudioName;
	/** Steps that run something, during which older results are stale. Bike restores
	 * earlier results without running anything. */
	readonly runs: readonly ("edit" | "history")[];
	/** It stays loaded behind another project. The Enso server opens one at a time, so its
	 * project closes. */
	readonly stays: boolean;
	open(desk: Desk, workflow: Workflow): Promise<void>;
	/** Two sources to add. `fill` completes a call that needs a value first. */
	readonly sources: readonly Component[];
	/** A table card and two components to add to it. */
	readonly table: string;
	readonly components: readonly [Component, Component];
	/** A card in `full` with a value to edit. */
	readonly argument: {
		readonly card: string;
		readonly role: "textbox" | "spinbutton";
		readonly field: RegExp;
		readonly start: string;
		readonly values: readonly [string, string, string];
		readonly rejected: string;
		/** Check the card's result for a value. */
		shows?(desk: Desk, value: string): Promise<void>;
	};
	/** An argument in `full` with a selector before its text field, the button that Tab
	 * reaches after it, and a field of another card. */
	readonly leave: {
		readonly card: string;
		readonly argument: string;
		/** The card shows the argument only once it is added. */
		readonly added?: true;
		readonly role: "textbox" | "spinbutton";
		readonly values: readonly [string, string, string];
		readonly next: string;
		readonly other: Pick<Studio["argument"], "card" | "role" | "field">;
	};
	/** A component with a required input that nothing fills in. */
	readonly call?: {
		readonly component: Component & Required<Pick<Component, "input">>;
		readonly input: string;
		/** What the result contains once the table itself is that input. */
		readonly result: string;
	};
	readonly optional?: {
		readonly component: Component;
		readonly argument: string;
		readonly role: "textbox" | "spinbutton";
		readonly value: string;
	};
	/** An output and an input in `full` that can be connected, and one that cannot. */
	readonly connect: {
		readonly from: string;
		readonly to: Input;
		readonly refused: string;
		readonly reason: RegExp;
	};
	/** Two connected inputs in `full`. */
	readonly swap: { readonly first: Input; readonly second: Input };
	/** A card in `full` to rename, and a name that is taken. */
	readonly rename: { readonly card: string; readonly taken: string };
	/** A card in `full` whose expression can be replaced, and how the card shows each value. */
	readonly expression?: {
		readonly card: string;
		readonly values: readonly [string, string];
		readonly reads: readonly [string, string];
	};
	/** A card in `full` whose removal leaves an input of another card missing. */
	readonly remove?: { readonly card: string; readonly consumer: string };
	/** The wire in `stream`, and the component that fits on it. */
	readonly insert?: {
		readonly from: string;
		readonly to: string;
		readonly choice: string;
		readonly card: string;
		/** Why the first of the two cards cannot be bypassed. */
		readonly fixed: string;
	};
	/** Start an edit in `full` that runs until the result is called. Omit for a project that
	 * applies every edit at once. */
	runLong?(desk: Desk): Promise<() => Promise<void>>;
	/** Where the browser keeps the project, if it can be saved and opened. */
	readonly storageKey?: string;
	/** A card in `full` and what its result contains. */
	readonly inspect: { readonly card: string; readonly result: string };
}
export interface Component {
	readonly choice: string;
	readonly search: string;
	readonly card: string;
	/** The input that takes the output it is added to. `table` if omitted. */
	readonly input?: string;
	readonly fill?: { readonly field: RegExp; readonly value: string };
}
export interface Input {
	readonly card: string;
	readonly input: string;
	readonly from?: string;
}
export const wire = (from: string, { card, input }: Input) =>
	`${from} → ${card}.${input}`;

/** The shared Studio workspace as a user operates it, whichever project is open. */
export class Desk {
	/** Every confirmation shown, and the answer to the next ones. */
	readonly asked: string[] = [];
	accept = true;
	/** Requests to a local server, as the page sends them. Other projects send none. */
	readonly sent: { readonly method: string; readonly context?: string }[] = [];
	constructor(
		readonly page: Page,
		readonly expect: typeof Expect,
	) {
		page.on("request", (request) => {
			const [, method] = /\/api\/studio\/(\w+)$/.exec(request.url()) ?? [];
			if (!method) return;
			const context =
				method === "discover"
					? request.postDataJSON()?.context?.kind
					: undefined;
			this.sent.push({ method, context });
		});
		page.on("dialog", async (dialog) => {
			this.asked.push(dialog.message());
			if (this.accept) await dialog.accept();
			else await dialog.dismiss();
		});
	}
	/** Whether the project has a server, so that the picker has to wait for its answers. */
	get served() {
		return this.sent.length > 0;
	}
	get canvas() {
		return this.page.locator(".canvas:visible");
	}
	get dialog() {
		return this.page.getByRole("dialog");
	}
	button(name: string | RegExp) {
		return this.page.getByRole("button", { name, exact: true });
	}
	/** A component in the open picker. An engine can offer the same name twice. */
	choice({ choice }: Component, from?: string) {
		const label = from ? `${choice} · from ${from}` : choice;
		return this.dialog
			.getByRole("button", { name: label, exact: true })
			.first();
	}
	/** Search in the open picker, which starts with a few suggestions, and choose. */
	async choose(component: Component, from?: string) {
		await this.page.getByRole("searchbox").fill(component.search);
		await this.choice(component, from).click();
		await this.expect(this.dialog).toHaveCount(0);
	}
	/** Hold back what a server offers in the picker until the result is called. */
	async holdDiscovery() {
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await this.page.route("**/api/studio/discover", async (route) => {
			await held;
			await route.fallback();
		});
		return release;
	}
	card(name: string) {
		return this.page.getByRole("article", { name, exact: true });
	}
	async file(entry: string) {
		await this.page.getByLabel("File", { exact: true }).click();
		await this.button(entry).click();
	}
	/** Wait for a project that was left and chosen again. An engine has to start. */
	async reopened(card: string) {
		await this.expect(this.button(`Rename ${card}`)).toBeEnabled({
			timeout: 120000,
		});
	}
	async history(action: "Undo" | "Redo") {
		await this.page.getByLabel("Edit", { exact: true }).click();
		await this.button(action).click();
	}
	/** Cards and wires on the canvas, by name. */
	graph() {
		return this.canvas.evaluate((canvas) => {
			const name = (id?: string) =>
				canvas
					.querySelector(`[data-node="${CSS.escape(id ?? "")}"]`)
					?.getAttribute("aria-label");
			return {
				cards: Array.from(canvas.querySelectorAll("[data-node]"), (card) =>
					card.getAttribute("aria-label"),
				).sort(),
				wires: Array.from(
					canvas.querySelectorAll<HTMLElement>("[data-source][data-argument]"),
					(port) =>
						`${name(port.dataset.source)} → ${name(
							port.closest<HTMLElement>("[data-node]")?.dataset.node,
						)}.${port.dataset.argument}`,
				).sort(),
			};
		});
	}
	async shows(expected: { cards: unknown; wires: unknown }) {
		await this.expect.poll(() => this.graph()).toEqual(expected);
		// Every wire that a card describes is also drawn.
		await this.expect(this.canvas.locator("path[data-producer]")).toHaveCount(
			(expected.wires as string[]).length,
		);
	}
	async wired(expected: string, present = true) {
		await this.expect
			.poll(async () => (await this.graph()).wires.includes(expected))
			.toBe(present);
	}
	/** The field that holds the card's value to edit. */
	value({
		argument,
	}: {
		readonly argument: Pick<Studio["argument"], "card" | "role" | "field">;
	}) {
		return this.card(argument.card).getByRole(argument.role, {
			name: argument.field,
		});
	}
	/** The part of a card that shows an input. A drag can end on it. */
	input({ card, input }: Input) {
		return this.card(card)
			.locator(`[data-argument="${input}"], [data-input="${input}"]`)
			.first();
	}
	async fill({ card, fill }: Component) {
		if (!fill) return;
		const field = this.card(card).getByRole("textbox", {
			name: fill.field,
		});
		await field.fill(fill.value);
		await field.press("Enter");
		await this.expect(this.button(`Rename ${card}`)).toBeEnabled();
	}
	async drag(from: Locator, to: Locator | { x: number; y: number }) {
		const middle = async (at: Locator) => {
			await at.scrollIntoViewIfNeeded();
			const box = await at.boundingBox();
			if (!box) throw Error("Expected a visible control.");
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};
		const end = "x" in to ? undefined : await middle(to);
		const start = await middle(from);
		const { x, y } =
			end ?? ("x" in to ? { x: start.x + to.x, y: start.y + to.y } : start);
		const { mouse } = this.page;
		await mouse.move(start.x, start.y);
		await mouse.down();
		await mouse.move(x, y, { steps: 8 });
		await this.expect(this.page.locator(".connection-drag")).toBeVisible();
	}
	/** Replace the whole text of Code. */
	async write(text: string) {
		const editor = this.page.getByRole("textbox", { name: "Workflow source" });
		await this.showCode(true);
		await editor.press("ControlOrMeta+a");
		if (text) await this.page.keyboard.insertText(text);
		else await editor.press("Backspace");
		return editor;
	}
	/** Compose text as an input method does. The result finishes it. */
	async compose(text: string) {
		const input = await this.page.context().newCDPSession(this.page);
		await input.send("Input.imeSetComposition", {
			text,
			selectionStart: text.length,
			selectionEnd: text.length,
		});
		return () => input.send("Input.insertText", { text });
	}
	async showCode(shown: boolean) {
		const toggle = this.button("Code");
		if ((await toggle.getAttribute("aria-expanded")) !== String(shown))
			await toggle.click();
		await this.expect(toggle).toHaveAttribute("aria-expanded", String(shown));
	}
	/** Note whether any frame from now on shows the picker without its components. */
	async watchLoading() {
		await this.page.evaluate(() => {
			const seen = { loading: false };
			Object.assign(window, { loadingFrames: seen });
			const probe = document.body.appendChild(document.createElement("div"));
			probe.style.cssText = "position:fixed;width:1px;height:1px";
			// An observer of sizes runs after layout and before paint. An animation frame runs
			// too early to see what its own frame shows.
			new ResizeObserver(() => {
				const text = document.querySelector("dialog[open]")?.textContent;
				if (text?.includes("Loading components")) seen.loading = true;
			}).observe(probe);
			let width = 1;
			const next = () => {
				width = 3 - width;
				probe.style.width = `${width}px`;
				requestAnimationFrame(next);
			};
			next();
		});
		return () =>
			this.page.evaluate(
				() =>
					(window as unknown as { loadingFrames: { loading: boolean } })
						.loadingFrames.loading,
			);
	}
	/** Note whether results are marked stale at any time from now on. That is also whether an
	 * edit is ever seen to run. */
	async watchStale() {
		await this.page.evaluate(() => {
			const seen = { stale: false };
			Object.assign(window, { staleResults: seen });
			new MutationObserver((changes) => {
				for (const { target } of changes)
					if (
						target instanceof HTMLElement &&
						target.dataset.stale === "true" &&
						target.offsetParent
					)
						seen.stale = true;
			}).observe(document.body, {
				subtree: true,
				attributeFilter: ["data-stale"],
			});
		});
		return () =>
			this.page.evaluate(
				() =>
					(window as unknown as { staleResults: { stale: boolean } })
						.staleResults.stale,
			);
	}
}

const bikeSteps = {
	stations: 'stations = sample("Bike trips")',
	minimum: "minimum = 200",
	busy: 'busy = stations.filter(column="Trips", at_least=200)',
	total: 'total = sum(busy, column="Trips")',
	otherTotal: 'otherTotal = sum(stations, column="Trips")',
};
const bikeWorkflows: Record<Workflow, readonly string[]> = {
	empty: [],
	table: [bikeSteps.stations],
	stream: [bikeSteps.stations, 'total = sum(stations, column="Trips")'],
	full: Object.values(bikeSteps),
};
export const bike: Studio = {
	name: "Bike",
	runs: ["edit"],
	stays: true,
	async open(desk, workflow) {
		await desk.file("Filtered bike trips");
		await desk
			.expect(desk.card("total"))
			.toContainText("596", { timeout: 30000 });
		await desk.write(bikeWorkflows[workflow].join("\n"));
		await desk
			.expect(desk.canvas.locator("[data-node]"))
			.toHaveCount(bikeWorkflows[workflow].length);
		await desk.expect(desk.canvas).toHaveAttribute("data-stale", "false");
		await desk.showCode(false);
	},
	sources: [
		{ choice: "Bike trips", search: "bike", card: "stations" },
		{ choice: "Number", search: "num", card: "minimum" },
	],
	table: "stations",
	components: [
		{ choice: "Filter", search: "fil", card: "busy" },
		{ choice: "Sum", search: "sum", card: "total" },
	],
	argument: {
		card: "minimum",
		role: "spinbutton",
		field: /^Value$/,
		start: "200",
		values: ["210", "220", "230"],
		rejected: "-1",
		shows: (desk, value) =>
			desk
				.expect(desk.card("minimum").locator(".step-result"))
				.toHaveText(value),
	},
	leave: {
		card: "busy",
		argument: "at_least",
		role: "spinbutton",
		values: ["210", "220", "230"],
		next: "Change expression for busy",
		other: { card: "minimum", role: "spinbutton", field: /^Value$/ },
	},
	connect: {
		from: "minimum",
		to: { card: "busy", input: "at_least" },
		refused: "total",
		reason: /cycle/,
	},
	swap: {
		first: { card: "total", input: "table", from: "busy" },
		second: { card: "otherTotal", input: "table", from: "stations" },
	},
	rename: { card: "minimum", taken: "busy" },
	expression: {
		card: "total",
		values: ['sum(stations, column="Trips")', 'sum(busy, column="Trips")'],
		reads: ['sum(stations, column="Trips")', 'sum(busy, column="Trips")'],
	},
	remove: { card: "busy", consumer: "total" },
	insert: {
		from: "stations",
		to: "total",
		choice: "Filter",
		card: "busy",
		fixed: "Only the filter can be bypassed.",
	},
	inspect: { card: "stations", result: "4 rows" },
	storageKey: "studio.current",
	// DuckDB runs in a worker, so a query that is not sent to it is not answered.
	async runLong(desk) {
		const { page } = desk;
		await page.evaluate(() => {
			const { prototype } = Worker;
			const send = prototype.postMessage;
			const held: (() => void)[] = [];
			prototype.postMessage = function (this: Worker, ...message: unknown[]) {
				held.push(() => Reflect.apply(send, this, message));
			};
			Object.assign(window, {
				releaseWorker() {
					prototype.postMessage = send;
					for (const run of held) run();
				},
			});
		});
		// Unlike `minimum`, this value feeds a query.
		const threshold = desk.card("busy").getByRole("spinbutton");
		await threshold.fill("210");
		await threshold.press("Enter");
		return () =>
			page.evaluate(() =>
				(window as unknown as { releaseWorker: () => void }).releaseWorker(),
			);
	},
};

const structuredItems = {
	table: ["table", "table", []],
	second: ["table", "second", []],
	limit: ["number", "limit", [1]],
	filter: ["filter", "filter", ["n1", null]],
	join: ["join", "join", ["n4", "n2"]],
} as const;
const structuredWorkflows: Record<
	Workflow,
	readonly (keyof typeof structuredItems)[]
> = {
	empty: [],
	table: ["table"],
	stream: ["table", "filter"],
	full: ["table", "second", "limit", "filter", "join"],
};
const structuredIds = Object.keys(structuredItems);
export const structured: Studio = {
	name: "Structured",
	runs: [],
	stays: true,
	async open(desk, workflow) {
		await desk.file("Structured graph");
		const items = structuredWorkflows[workflow].map((key) => {
			const [operation, name, values] = structuredItems[key];
			const id = `n${structuredIds.indexOf(key) + 1}`;
			return { id, name, operation, values };
		});
		await replaceProject(
			desk.page,
			projectFile(
				JSON.stringify({
					format: "structured-1",
					graphId: "session-suite",
					revision: 0,
					next: structuredIds.length + 1,
					items,
				}),
			),
		);
		await desk
			.expect(desk.canvas.locator("[data-node]"))
			.toHaveCount(items.length);
	},
	sources: [
		{ choice: "Table", search: "tab", card: "table" },
		{ choice: "Number", search: "num", card: "number" },
	],
	table: "table",
	components: [
		{ choice: "Filter", search: "fil", card: "filter" },
		{ choice: "Join", search: "joi", card: "join" },
	],
	argument: {
		card: "limit",
		role: "spinbutton",
		field: /^value$/,
		start: "1",
		values: ["2", "3", "4"],
		rejected: "-0",
	},
	leave: {
		card: "filter",
		argument: "minimum",
		added: true,
		role: "spinbutton",
		values: ["2", "3", "4"],
		next: "Remove minimum",
		other: { card: "limit", role: "spinbutton", field: /^value$/ },
	},
	optional: {
		component: { choice: "Filter", search: "fil", card: "filter" },
		argument: "minimum",
		role: "spinbutton",
		value: "5",
	},
	connect: {
		from: "limit",
		to: { card: "filter", input: "minimum" },
		refused: "join",
		reason: /number/,
	},
	swap: {
		first: { card: "join", input: "table", from: "filter" },
		second: { card: "join", input: "right", from: "second" },
	},
	rename: { card: "limit", taken: "table" },
	remove: { card: "table", consumer: "filter" },
	insert: {
		from: "table",
		to: "filter",
		choice: "Filter",
		card: "filter2",
		fixed: "Only a filter can be bypassed or moved.",
	},
	inspect: { card: "table", result: "no results" },
	storageKey: "studio.structured",
};

const ensoSteps = ["rest = trips.drop 2", "both = trips.zip right=rest"];
const ensoWorkflows: Record<Workflow, readonly string[]> = {
	// The project that the server creates is the smallest one it offers.
	empty: [],
	table: [],
	stream: [],
	full: ensoSteps,
};
/** The project's two cards, `trips` and `count`, and then the given ones. */
const ensoSource = (steps: readonly string[]) =>
	tripsSource.replace(
		/^( +)count \+ 0$/m,
		(result, indent) =>
			steps.map((step) => `${indent}${step}\n`).join("") + result,
	);
export const enso: Studio = {
	name: "Enso",
	runs: ["edit", "history"],
	stays: false,
	async open(desk, workflow) {
		await desk.file("Enso tables");
		await desk
			.expect(desk.button("Rename trips"))
			.toBeEnabled({ timeout: 120000 });
		const steps = ensoWorkflows[workflow];
		if (!steps.length) return;
		await desk.write(ensoSource(steps));
		await desk.button("Enable live editing").click();
		await desk
			.expect(desk.canvas.locator("[data-node]"))
			.toHaveCount(2 + steps.length);
		await desk.expect(desk.button("Rename trips")).toBeEnabled();
		await desk.showCode(false);
	},
	sources: ["new", "new2"].map((card, i) => ({
		choice: "Table.new",
		search: "Table.new",
		card,
		fill: { field: /columns/, value: `[["Value", [${i}, 20, 30]]]` },
	})),
	table: "trips",
	components: [
		{
			choice: "row_count",
			search: "row_count",
			card: "row_count",
			input: "self",
		},
		{ choice: "take", search: "take", card: "take", input: "self" },
	],
	argument: {
		card: "rest",
		role: "textbox",
		field: /range/,
		start: "2",
		values: ["1", "3", "4"],
		rejected: "no_such_name",
		// Four rows, less those dropped, below a heading.
		shows: (desk, value) =>
			desk.expect(desk.card("rest").getByRole("row")).toHaveCount(5 - +value),
	},
	leave: {
		card: "rest",
		argument: "range",
		role: "textbox",
		values: ["1", "3", "4"],
		next: "Remove range",
		other: { card: "trips", role: "textbox", field: /columns/ },
	},
	call: {
		component: { choice: "zip", search: "zip", card: "zip", input: "self" },
		input: "right",
		result: "Right Station",
	},
	optional: {
		component: { choice: "take", search: "take", card: "take" },
		argument: "range",
		role: "textbox",
		value: "2",
	},
	connect: {
		from: "trips",
		to: { card: "both", input: "right" },
		refused: "count",
		reason: /count cannot connect to both\.right/,
	},
	swap: {
		first: { card: "both", input: "self", from: "trips" },
		second: { card: "both", input: "right", from: "rest" },
	},
	rename: { card: "count", taken: "rest" },
	// The wire shows the receiver, so the card leaves it out.
	expression: {
		card: "rest",
		values: ["trips.drop 1", "trips.drop 3"],
		reads: ["drop 1", "drop 3"],
	},
	inspect: { card: "trips", result: "4 rows" },
	async runLong(desk) {
		const { page } = desk;
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route("**/api/studio/commit", async (route) => {
			await held;
			await route.fallback();
		});
		const range = desk.card("rest").getByRole("textbox", { name: /range/ });
		await range.fill("1");
		await range.press("Enter");
		return async () => release();
	},
};

/** Answer the page's requests with the test double. The page closes the project. */
export async function serveDouble(page: Page) {
	const server = ensoDouble({ source: tripsSource });
	await page.route("**/api/studio/*", async (route) => {
		const request = route.request();
		const body = request.postDataBuffer() ?? Buffer.from("{}");
		const headers = await request.allHeaders();
		const json = headers["content-type"] === "application/json";
		const reply = await server.fetch(new URL(request.url()).pathname, {
			method: request.method(),
			headers: Object.fromEntries(
				Object.entries(headers).filter(([name]) => !name.startsWith(":")),
			),
			body: json ? body.toString() : new Blob([new Uint8Array(body)]),
		});
		await route
			.fulfill({
				status: reply.status,
				contentType: "application/json",
				body: await reply.text(),
			})
			// The page can cancel a query, or close, before its answer arrives.
			.catch(() => {});
	});
}
