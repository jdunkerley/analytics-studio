import { expect } from "@playwright/test";
import { engine } from "./engine";
import { test } from "./enso-cleanup";
import { chooseFile, exportProject, replaceProject } from "./menus";
import {
	bike,
	Desk,
	enso,
	type Input,
	type Studio,
	serveDouble,
	structured,
	wire,
} from "./session-studios";
import {
	type Behaves,
	type Difference,
	judge,
	type Skip,
	skipped,
} from "./session-suite";

// Every project runs the same interactions, whatever its backend. A project may only
// differ where one of the two lists below says so. Both lists are checked, so an entry
// has to go as soon as it is no longer true. See "Testing" in
// docs/superpowers/specs/2026-12-23-studio-session-design.md.

const skips: readonly Skip[] = [
	{
		studio: "Bike",
		interaction: 3,
		reason: "No Bike component starts with a required input missing.",
	},
	{
		studio: "Structured",
		interaction: 3,
		reason: "No Structured component starts with a required input missing.",
	},
	{
		studio: "Bike",
		interaction: 6,
		reason: "No Bike component has an optional argument.",
	},
	{
		studio: "Enso",
		interaction: 11,
		reason: "The Enso server has no delete command (#81).",
	},
	{
		studio: "Enso",
		interaction: 12,
		reason: "The Enso server has no insert or bypass command (#81).",
	},
	{
		studio: "Structured",
		interaction: 13,
		reason: "Structured has no Code by design.",
	},
	{
		studio: "Enso",
		interaction: 17,
		reason: "An Enso project is temporary and has no files.",
	},
	{
		studio: "Structured",
		interaction: 18,
		reason:
			"Structured applies every edit at once, so nothing is left running.",
	},
];
// Every project now does what the spec approved. An entry here records one that does not.
const differences: readonly Difference[] = [];

interface Context {
	readonly desk: Desk;
	readonly studio: Studio;
	readonly expect: typeof expect;
	readonly behaves: Behaves;
}
interface Interaction {
	readonly title: string;
	run(context: Context): Promise<void>;
	/** Whether a project that skips this could do it after all. */
	possible?(context: Context): Promise<boolean>;
}

/** Row 6: results count as stale while an edit or history step runs. */
async function goesStale(
	{ desk, studio, expect }: Context,
	kind: "edit" | "history",
	edit: () => Promise<void>,
) {
	if (!studio.runs.includes(kind)) return edit();
	const wentStale = await desk.watchStale();
	await edit();
	expect(await wentStale()).toBe(true);
}
/** Row 1: a card that was just added takes the focus. */
const focusesCard = ({ desk, expect }: Context, card: string) =>
	expect(desk.card(card)).toBeFocused();
/** Open the menu that connects an output, by keyboard. */
async function connectMenu({ desk }: Context, from: string) {
	const connect = desk.button(`Connect ${from} to an input…`);
	const loading = desk.dialog.getByText("Loading components…");
	const release = await desk.holdDiscovery();
	await desk.button(`Add step from ${from}`).press("Enter");
	await desk.expect(connect).toBeVisible();
	if (desk.served) await desk.expect(loading).toBeVisible();
	await desk.expect(connect).toBeFocused();
	release();
	await desk.expect(loading).toHaveCount(0);
	// On Enso an Enter meant for this button would add a component if search took the focus.
	// Bike and Structured offer no components for these cards, only connections, so their
	// picker has no search to start in.
	await desk.expect(connect).toBeFocused();
	await connect.press("Enter");
}
const connectTo = ({ card, input }: Input) =>
	RegExp(`^Connect .*${card}\\.${input}`);

const interactions: readonly Interaction[] = [
	{
		title: "add a source from the canvas, by pointer and by keyboard",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "empty");
			const before = await desk.graph();
			const [first, second] = studio.sources;
			if (!first || !second) throw Error("Expected two sources.");
			await desk.button("Add source").click();
			await desk.choose(first);
			await focusesCard(context, first.card);
			await desk.fill(first);

			const search = desk.page.getByRole("searchbox");
			const release = await desk.holdDiscovery();
			await desk.button("Add source").press("Enter");
			// Search is there before the components are. Enter waits for them, and what was
			// typed meanwhile stays.
			await expect(search).toBeFocused();
			await desk.page.keyboard.type(second.search);
			if (desk.served) {
				await expect(
					desk.dialog.getByText("Loading components…"),
				).toBeVisible();
				await desk.page.keyboard.press("Enter");
				await expect(desk.dialog).toBeVisible();
			}
			release();
			await expect(desk.choice(second)).toBeVisible();
			await expect(search).toBeFocused();
			await expect(search).toHaveValue(second.search);
			await desk.page.keyboard.press("ArrowDown");
			await expect(desk.choice(second)).toBeFocused();
			await desk.page.keyboard.press("Enter");
			await expect(desk.dialog).toHaveCount(0);
			await focusesCard(context, second.card);
			await desk.fill(second);
			await desk.shows({
				cards: [...before.cards, first.card, second.card].sort(),
				wires: before.wires,
			});
		},
	},
	{
		title: "add a component from an output, by its button and by dropping it",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "table");
			const before = await desk.graph();
			const [first, second] = studio.components;
			const { table } = studio;
			const output = desk.button(`Add step from ${table}`);
			// The picker starts in search if the project answers at once. Otherwise it starts
			// on Connect, which the answer leaves alone.
			await output.press("Enter");
			await expect(
				desk.dialog.locator(".component-choice").first(),
			).toBeVisible();
			await expect(
				desk.served
					? desk.button(`Connect ${table} to an input…`)
					: desk.page.getByRole("searchbox"),
			).toBeFocused();
			await desk.page.keyboard.press("Escape");
			await expect(output).toBeFocused();
			await output.click();
			await desk.choose(first, table);
			await expect(desk.card(first.card)).toBeVisible();
			await focusesCard(context, first.card);

			const showedLoading = await desk.watchLoading();
			await desk.drag(output, { x: 90, y: 38 });
			await desk.page.mouse.up();
			await expect(
				desk.dialog.locator(".component-choice").first(),
			).toBeVisible();
			// Only a project with a server has something to wait for.
			if (!desk.served) expect(await showedLoading()).toBe(false);
			await desk.choose(second, table);
			const wired = studio.components.map(({ card, input }) =>
				wire(table, { card, input: input ?? "table" }),
			);
			await desk.shows({
				cards: [...before.cards, first.card, second.card].sort(),
				wires: [...before.wires, ...wired].sort(),
			});
		},
	},
	{
		title: "start a call with a missing input, fill it and undo it in one step",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "table");
			if (!studio.call) throw Error("Expected a call with a missing input.");
			const { table } = studio;
			const { component, input, result } = studio.call;
			const before = await desk.graph();
			await desk.button(`Add step from ${table}`).click();
			await desk.choose(component, table);
			const card = desk.card(component.card);
			await expect(card).toContainText(`Missing ${input}`);
			const receiver = wire(table, {
				card: component.card,
				input: component.input,
			});
			const filled = wire(table, { card: component.card, input });
			await expect
				.poll(async () => (await desk.graph()).wires)
				.toEqual([...before.wires, receiver].sort());
			await card
				.getByRole("combobox", { name: input, exact: true })
				.selectOption(table);
			await expect(card.getByRole("table")).toContainText(result);
			await expect(card).not.toContainText("Missing");
			await desk.wired(filled);
			await desk.history("Undo");
			await desk.shows(before);
			await desk.history("Redo");
			await desk.wired(filled);
		},
		// Try everything that can be added to a workflow holding one table.
		async possible({ desk, studio, expect }) {
			await studio.open(desk, "table");
			const cards = desk.canvas.locator("[data-node]");
			const count = await cards.count();
			for (const trigger of ["Add source", `Add step from ${studio.table}`]) {
				// A project without wires has nothing to add to an output.
				if (trigger !== "Add source" && !(await desk.button(trigger).count()))
					continue;
				await desk.button(trigger).click();
				const choices = desk.dialog.locator(".component-choice");
				await expect(choices.first()).toBeVisible();
				const offered = await choices.count();
				await desk.page.keyboard.press("Escape");
				for (let i = 0; i < offered; i++) {
					await desk.button(trigger).click();
					await choices.nth(i).click();
					await expect(cards).toHaveCount(count + 1);
					// A waiting call says so in text. A graph input is marked instead.
					if (
						(await desk.canvas
							.getByText(/^Missing /)
							.or(desk.canvas.locator("[data-missing=true]"))
							.count()) > 0
					)
						return true;
					await desk.history("Undo");
					await expect(cards).toHaveCount(count);
				}
			}
			return false;
		},
	},
	{
		title:
			"edit an argument with Enter and with blur, and restore it with Escape",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "full");
			const { start, values, shows } = studio.argument;
			const field = desk.value(studio);
			await expect(field).toHaveValue(start);
			await goesStale(context, "edit", async () => {
				await field.fill(values[0]);
				await field.press("Enter");
				await shows?.(desk, values[0]);
				await expect(field).toBeEnabled();
			});
			await expect(field).toHaveValue(values[0]);
			await field.fill(values[1]);
			await field.blur();
			await shows?.(desk, values[1]);
			await expect(field).toBeEnabled();
			await expect(field).toHaveValue(values[1]);
			await field.fill(values[2]);
			await field.press("Escape");
			await expect(field).toHaveValue(values[1]);
			await desk.history("Undo");
			await expect(field).toHaveValue(values[0]);
			await shows?.(desk, values[0]);
			await desk.history("Undo");
			await expect(field).toHaveValue(start);
		},
	},
	{
		title: "keep a rejected value when leaving the field, then correct it",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { card, values, rejected, shows } = studio.argument;
			const field = desk.value(studio);
			const alert = desk.card(card).getByRole("alert");
			await field.fill(rejected);
			await field.press("Enter");
			await expect(alert).toBeVisible();
			await expect(field).toBeFocused();
			const reason = await alert.innerText();
			await field.blur();
			await expect(field).toHaveValue(rejected);
			await expect(alert).toHaveText(reason);
			await field.fill(values[0]);
			await field.press("Enter");
			await expect(alert).toHaveCount(0);
			await expect(field).toHaveValue(values[0]);
			await shows?.(desk, values[0]);
		},
	},
	{
		title: "add and remove an optional argument",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "table");
			if (!studio.optional) throw Error("Expected an optional argument.");
			const { component, argument, role, value } = studio.optional;
			await desk.button(`Add step from ${studio.table}`).click();
			await desk.choose(component, studio.table);
			const add = desk.button(`Add argument to ${component.card}`);
			const field = desk
				.card(component.card)
				.getByRole(role, { name: RegExp(argument) });
			await expect(field).toHaveCount(0);
			await add.click();
			await desk.button(argument).click();
			// The argument's first control takes the focus. It can offer outputs as well.
			await expect(
				desk.input({ card: component.card, input: argument }).locator(":focus"),
			).toHaveCount(1);
			await field.fill(value);
			await field.press("Enter");
			await expect(add).toHaveCount(0);
			await expect(field).toHaveValue(value);
			await desk.button(`Remove ${argument}`).click();
			await expect(field).toHaveCount(0);
			await expect(add).toBeEnabled();
			await desk.history("Undo");
			await expect(field).toHaveValue(value);
		},
		async possible({ desk, studio, expect }) {
			await studio.open(desk, "full");
			await expect(desk.card(studio.rename.card)).toBeVisible();
			return (await desk.button(/^Add argument to /).count()) > 0;
		},
	},
	{
		title:
			"connect an output by dragging and by keyboard, and explain a refusal",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "full");
			const { from, to, refused, reason } = studio.connect;
			const before = await desk.graph();
			const output = desk.button(`Add step from ${from}`);
			const input = desk.input(to);
			const targetQueries = () =>
				desk.sent.filter((s) => s.context === "targets").length;
			let queried = targetQueries();
			await desk.drag(output, input);
			await expect(input).toHaveAttribute("data-eligible", "true");
			await desk.page.mouse.up();
			await desk.button(connectTo(to)).click();
			await desk.wired(wire(from, to));
			await expect(desk.dialog).toHaveCount(0);
			// One query serves the whole drag. A project without a server sends none.
			const once = desk.served ? 1 : 0;
			expect(targetQueries() - queried).toBe(once);
			await desk.history("Undo");
			await desk.shows(before);

			// Drop before the answer. The menu waits for the query that is on its way.
			queried = targetQueries();
			const release = await desk.holdDiscovery();
			await desk.drag(output, input);
			await desk.page.mouse.up();
			await expect(desk.dialog).toBeVisible();
			if (desk.served)
				await expect(desk.dialog).toContainText("Checking connections…");
			release();
			await expect(desk.button(connectTo(to))).toBeFocused();
			expect(targetQueries() - queried).toBe(once);
			await desk.page.keyboard.press("Escape");
			await expect(desk.dialog).toHaveCount(0);
			await desk.shows(before);

			await connectMenu(context, from);
			const choice = desk.button(connectTo(to));
			await expect(choice).toBeVisible();
			await desk.page.keyboard.press("Escape");
			await expect(output).toBeFocused();
			await connectMenu(context, from);
			await choice.press("Enter");
			await desk.wired(wire(from, to));
			await expect(desk.dialog).toHaveCount(0);
			await expect(output).toBeFocused();
			await desk.history("Undo");
			await desk.shows(before);

			await desk.drag(desk.button(`Add step from ${refused}`), input);
			await desk.page.mouse.up();
			await expect(desk.dialog).toContainText(reason);
			await expect(desk.button(connectTo(to))).toHaveCount(0);
			await desk.page.keyboard.press("Escape");
			await desk.shows(before);
		},
	},
	{
		title: "swap two connected inputs and undo both together",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { first, second } = studio.swap;
			const before = await desk.graph();
			const from = first.from ?? "";
			const other = second.from ?? "";
			await desk
				.button(`Move ${from} connection to ${first.card} ${first.input}`)
				.press("Enter");
			await desk
				.button(RegExp(`^Swap inputs.*${second.card}\\.${second.input}`))
				.press("Enter");
			await desk.wired(wire(other, first));
			const swapped = await desk.graph();
			expect(swapped.cards).toEqual(before.cards);
			expect(swapped.wires).toEqual(
				before.wires
					.filter((w) => w !== wire(from, first) && w !== wire(other, second))
					.concat(wire(other, first), wire(from, second))
					.sort(),
			);
			await desk.history("Undo");
			await desk.shows(before);
		},
	},
	{
		title:
			"rename a card and change an expression with Enter and with blur, and reject a duplicate name",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "full");
			const { card, taken } = studio.rename;
			const name = desk.page.getByLabel("Name", { exact: true });
			await desk.button(`Rename ${card}`).click();
			await name.fill("renamed");
			await name.press("Enter");
			await expect(desk.button("Rename renamed")).toBeEnabled();
			await desk.button("Rename renamed").click();
			await name.fill("again");
			await name.blur();
			await expect(desk.button("Rename again")).toBeEnabled();
			await desk.button("Rename again").click();
			await name.fill(taken);
			await name.press("Enter");
			await expect(desk.card("again").getByRole("alert")).toBeVisible();
			await expect(name).toBeFocused();
			// Row 12: only an open field fades the names that it keeps from opening.
			await expect(desk.button(`Rename ${taken}`)).toBeDisabled();
			await expect(desk.button(`Rename ${taken}`)).toHaveCSS("opacity", "0.45");
			// Every + says what has to be done first, and needs no picker to say it.
			const pluses = desk.canvas.locator(
				'.output-add, .wire-insert, [aria-label="Add source"]',
			);
			const unfinished = "Press Enter or Escape in the open field first.";
			expect(await pluses.count()).toBeGreaterThan(2);
			for (const plus of await pluses.all()) {
				await expect(plus).toBeDisabled();
				await expect(plus).toHaveAttribute("title", unfinished);
			}
			await name.press("Escape");
			await expect(desk.button("Add source")).not.toHaveAttribute(
				"title",
				unfinished,
			);
			await desk.button("Rename again").click();
			await name.fill(taken);
			// The refusal must not take the focus back, because that closes the menu.
			await desk.page.getByLabel("File", { exact: true }).click();
			await expect(desk.card("again").getByRole("alert")).toBeVisible();
			await expect(desk.button("Bike trips")).toBeVisible();
			await desk.page.keyboard.press("Escape");
			await expect(name).toHaveValue(taken);
			await name.press("Escape");
			await expect(desk.button("Rename again")).toBeEnabled();

			const change = desk.button(/^Change expression for /);
			if (!studio.expression) return expect(change).toHaveCount(0);
			const { card: changed, values, reads } = studio.expression;
			const open = desk.button(`Change expression for ${changed}`);
			const field = desk.page.getByLabel("Expression", { exact: true });
			for (const [i, value] of values.entries())
				await goesStale(context, "edit", async () => {
					await open.click();
					await field.fill(value);
					if (i) await field.blur();
					else await field.press("Enter");
					await expect(open).toHaveText(reads[i] ?? "");
					await expect(open).toBeEnabled();
				});
		},
	},
	{
		title: "undo and redo, checking cards and wires each time",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "table");
			const states = [await desk.graph()];
			for (const component of studio.components) {
				await desk.button(`Add step from ${studio.table}`).click();
				await desk.choose(component, studio.table);
				await expect(desk.button(`Rename ${component.card}`)).toBeEnabled();
				states.push(await desk.graph());
			}
			const [none, one, two] = states;
			if (!none || !one || !two) throw Error("Expected three states.");
			expect(two.cards).toHaveLength(none.cards.length + 2);
			await goesStale(context, "history", async () => {
				await desk.history("Undo");
				await desk.shows(one);
			});
			await desk.history("Undo");
			await desk.shows(none);
			await desk.history("Redo");
			await desk.shows(one);
			await desk.history("Redo");
			await desk.shows(two);
		},
	},
	{
		title: "delete a card, see the missing input and undo",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			if (!studio.remove) throw Error("Expected a card to delete.");
			const { card, consumer } = studio.remove;
			const before = await desk.graph();
			for (const by of ["key", "icon"]) {
				await desk.card(card).focus();
				if (by === "key") await desk.page.keyboard.press("Delete");
				else await desk.button(`Delete ${card}`).click();
				await expect(desk.card(card)).toHaveCount(0);
				await expect(
					desk.card(consumer).locator("[data-missing=true]"),
				).toContainText(/missing/i);
				await desk.history("Undo");
				await desk.shows(before);
			}
		},
		async possible({ desk, studio, expect }) {
			await studio.open(desk, "table");
			const card = desk.card(studio.table);
			await card.focus();
			if (await desk.button(/^Delete /).count()) return true;
			const sent = () => desk.sent.filter((s) => s.method === "commit").length;
			const before = sent();
			await desk.page.keyboard.press("Delete");
			// The key sends its edit at once, however long the engine then takes. Allow a
			// second for a page that is busy.
			return expect
				.poll(async () => sent() > before || (await card.count()) === 0, {
					timeout: 1000,
				})
				.toBe(true)
				.then(
					() => true,
					() => false,
				);
		},
	},
	{
		title: "insert on a wire, and bypass",
		async run(context) {
			const { desk, studio, expect } = context;
			await studio.open(desk, "stream");
			if (!studio.insert) throw Error("Expected a wire to insert on.");
			const { from, to, choice, card, fixed } = studio.insert;
			const before = await desk.graph();
			const plus = desk.canvas.locator(".wire-insert");
			await expect(plus).toHaveCount(1);
			// Row 3: one name on every project, and the component browser.
			await expect(plus).toHaveAccessibleName(
				`Insert between ${from} and ${to}`,
			);
			const step = desk.dialog
				.locator(".component-choice")
				.filter({ hasText: RegExp(choice, "i") });
			await plus.click();
			await expect(desk.dialog).toHaveAccessibleName(
				`Insert between ${from} and ${to}`,
			);
			await expect(desk.page.getByRole("searchbox")).toBeFocused();
			await desk.page.keyboard.press("Escape");
			await expect(plus).toBeFocused();
			await plus.click();
			await step.click();
			await focusesCard(context, card);
			await expect(desk.dialog).toHaveCount(0);
			const inserted = await desk.graph();
			expect(inserted.wires).toHaveLength(before.wires.length + 1);
			expect(inserted.wires).toContain(`${from} → ${card}.table`);
			expect(inserted.wires).toContain(`${card} → ${to}.table`);

			// Rows 2 and 4: a popover with Bypass, which asks nothing.
			await desk.button(`Actions for ${card}`).click();
			const bypass = desk.button("Bypass");
			await expect(bypass).toBeEnabled();
			await expect(desk.dialog).toHaveCount(0);
			await bypass.click();
			await desk.shows(before);
			await expect(desk.button("Add source")).toBeFocused();
			await desk.history("Undo");
			await desk.shows(inserted);
			await desk.history("Undo");
			await desk.shows(before);

			await desk.button(`Actions for ${from}`).click();
			await expect(bypass).toBeDisabled();
			await expect(bypass).toHaveAccessibleDescription(fixed);
			await desk.page.keyboard.press("Escape");
			await expect(bypass).toHaveCount(0);
			await expect(desk.button(`Actions for ${from}`)).toBeFocused();

			// The card menu keeps its own way to the same picker.
			await desk.button(`Actions for ${to}`).press("Enter");
			await desk.button(`Insert before ${to}`).press("Enter");
			await step.click();
			await focusesCard(context, card);
			await desk.shows(inserted);
		},
		async possible({ desk, studio }) {
			await studio.open(desk, "table");
			if (await desk.canvas.locator(".wire-insert").count()) return true;
			for (const card of (await desk.graph()).cards) {
				const menu = desk.button(`Actions for ${card}`);
				if (await menu.count()) await menu.click();
				for (const name of ["Bypass", /^Insert /])
					if (await desk.button(name).count()) return true;
			}
			return false;
		},
	},
	{
		title: "break Code, see stale results and restore it with Escape",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { page } = desk;
			const drawer = page.locator(".work-drawer:visible");
			// Row 7: the drawer says whether Code is live, and nothing else does.
			const status = drawer.getByRole("status");
			await desk.showCode(false);
			await expect(status).toHaveText("Live");
			await expect(page.locator("header").getByRole("status")).toHaveCount(0);
			await desk.showCode(true);
			await expect(status).toHaveText("Live");
			const editor = page.getByRole("textbox", { name: "Workflow source" });
			const before = await desk.graph();
			const source = await editor.innerText();
			const { card, result } = studio.inspect;
			await desk.card(card).focus();
			await desk.button("Inspector").click();
			const inspector = page.getByLabel("Inspector", { exact: true });
			await expect(inspector).toContainText(result);
			await expect(inspector).not.toContainText(/stale/i);

			await desk.write("main =");
			await expect(drawer.getByRole("alert")).toBeVisible();
			await expect(desk.canvas).toHaveAttribute("data-stale", "true");
			expect(await desk.graph()).toEqual(before);
			// Row 12: nothing can be edited until Code is fixed, but it can be read.
			const texts = desk.canvas.getByRole("button", {
				name: /^(Rename|Change expression for) /,
			});
			await expect(texts).not.toHaveCount(0);
			for (const text of await texts.all()) {
				await expect(text).toBeDisabled();
				await expect(text).toHaveCSS("opacity", "1");
			}
			await expect(status).toHaveText("Stale results · Esc to restore");
			await desk.showCode(false);
			await expect(status).toHaveText("Stale results · Esc to restore");
			await desk.showCode(true);
			// Row 8: the last confirmed result stays, and says that it is stale.
			await expect(inspector).toContainText(`${result} · Stale`);
			async function restore() {
				await editor.press("Escape");
				await expect(drawer.getByRole("alert")).toHaveCount(0);
				await expect(status).toHaveText("Live");
				await expect(desk.canvas).toHaveAttribute("data-stale", "false");
				expect(await editor.innerText()).toBe(source);
				await expect(inspector).toContainText(result);
				await expect(inspector).not.toContainText(/stale/i);
				await desk.shows(before);
			}
			await restore();

			// Row 10: text that is still being composed does not run.
			await editor.press("ControlOrMeta+a");
			const finish = await desk.compose("é");
			await expect(editor).toHaveText("é");
			await page.waitForTimeout(1000);
			await expect(status).toHaveText("Updating…");
			// Replacing a selection empties Code first, which must not run either.
			expect(await desk.graph()).toEqual(before);
			await expect(drawer.getByRole("alert")).toHaveCount(0);
			await finish();
			await expect(drawer.getByRole("alert")).toBeVisible();
			await restore();
		},
		async possible({ desk, studio }) {
			await studio.open(desk, "full");
			return (await desk.button("Code").count()) > 0;
		},
	},
	{
		title: "open the Inspector on a card",
		// Row 9: Structured has one too, which says that the project has no results.
		async run({ desk, studio }) {
			await studio.open(desk, "full");
			const { card, result } = studio.inspect;
			await desk.card(card).focus();
			await desk.button("Inspector").click();
			const inspector = desk.page.getByLabel("Inspector", { exact: true });
			await desk.expect(inspector.getByRole("heading")).toHaveText(card);
			await desk.expect(inspector).toContainText(result);
			await desk.card(studio.argument.card).focus();
			await desk
				.expect(inspector.getByRole("heading"))
				.toHaveText(studio.argument.card);
		},
	},
	{
		title:
			"ask once before leaving unfinished work, keep it on cancel and discard it on accept",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { page } = desk;
			const project = page.locator(".project-name");
			const opened = await project.innerText();
			const before = await desk.graph();
			const { card: renamed, taken } = studio.rename;
			const redo = page.locator('[data-history="redo"]');
			/** Stay at first, and then go and come back. */
			async function leave(question: string, kept: () => Promise<void>) {
				const { length } = desk.asked;
				desk.accept = false;
				await desk.file("Bike trips");
				await expect.poll(() => desk.asked.slice(length)).toEqual([question]);
				await expect(project).toHaveText(opened);
				await kept();
				desk.accept = true;
				await desk.file("Bike trips");
				await expect(project).toHaveText("Bike trips");
				expect(desk.asked.slice(length)).toEqual([question, question]);
				await expect(desk.card("stations")).toBeVisible();
				await desk.file(opened);
				await desk.reopened(renamed);
				await desk.shows(before);
				await expect(desk.canvas.getByRole("alert")).toHaveCount(0);
				await expect(redo).toBeDisabled();
			}
			const cardEdit = "Discard the unsaved card edit and switch projects?";

			// Code comes first, while the user has agreed to run it.
			if (await desk.button("Code").count()) {
				const editor = page.getByRole("textbox", { name: "Workflow source" });
				await desk.showCode(true);
				const source = await editor.innerText();
				await desk.write("main =");
				const reason = page.locator(".work-drawer:visible").getByRole("alert");
				await expect(reason).toBeVisible();
				await leave(
					"Discard unsaved changes in Code and switch projects?",
					async () => {
						await expect(editor).toHaveText("main =");
						await expect(reason).toBeVisible();
					},
				);
				await desk.showCode(true);
				await expect.poll(() => editor.innerText()).toBe(source);
				await desk.showCode(false);
			}

			const name = page.getByLabel("Name", { exact: true });
			await desk.button(`Rename ${renamed}`).click();
			await name.fill(taken);
			await name.press("Enter");
			await expect(desk.card(renamed).getByRole("alert")).toBeVisible();
			await leave(cardEdit, () => expect(name).toHaveValue(taken));
			await expect(name).toHaveCount(0);

			const { card, rejected, start } = studio.argument;
			const field = desk.value(studio);
			await field.fill(rejected);
			await field.press("Enter");
			await expect(desk.card(card).getByRole("alert")).toBeVisible();
			await leave(cardEdit, () => expect(field).toHaveValue(rejected));
			await expect(field).toHaveValue(start);

			// Nothing is left to ask about.
			const { length } = desk.asked;
			await desk.file("Bike trips");
			await expect(project).toHaveText("Bike trips");
			expect(desk.asked).toHaveLength(length);
		},
	},
	{
		title:
			"keep the undo history of a project that stays loaded, and offer it nowhere else",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { page } = desk;
			const opened = await page.locator(".project-name").innerText();
			const before = await desk.graph();
			const name = page.getByLabel("Name", { exact: true });
			await desk.button(`Rename ${studio.rename.card}`).click();
			await name.fill("renamed");
			await name.press("Enter");
			await expect(desk.button("Rename renamed")).toBeEnabled();
			const renamed = await desk.graph();
			const { length } = desk.asked;
			await desk.file("Bike trips");
			expect(desk.asked).toHaveLength(length);
			await page.getByLabel("Edit", { exact: true }).click();
			await expect(
				page.getByText("Read-only workflow", { exact: true }),
			).toBeVisible();
			await expect(page.locator("[data-history]")).toHaveCount(0);
			await page.keyboard.press("Escape");

			await desk.file(opened);
			await desk.reopened("renamed");
			await desk.shows(renamed);
			const undo = page.locator('[data-history="undo"]');
			if (!studio.stays) return expect(undo).toBeDisabled();
			await desk.history("Undo");
			await desk.shows(before);
			await desk.history("Redo");
			await desk.shows(renamed);
		},
	},
	{
		title:
			"save the project in the browser, export it, and open a file only once the user agrees",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { page } = desk;
			const { storageKey } = studio;
			if (!storageKey) throw Error("Expected a project that can be saved.");
			const opened = await page.locator(".project-name").innerText();
			const before = await desk.graph();
			const path = await exportProject(page);
			const { card, taken } = studio.rename;
			const name = page.getByLabel("Name", { exact: true });
			await desk.button(`Rename ${card}`).click();
			await name.fill("renamed");
			await name.press("Enter");
			await expect(desk.button("Rename renamed")).toBeEnabled();
			const edited = await desk.graph();
			const saved = () =>
				page.evaluate((key) => localStorage.getItem(key), storageKey);
			await expect.poll(saved).toContain("renamed");

			// Unfinished work has to be finished or given up first.
			await desk.button("Rename renamed").click();
			await name.fill(taken);
			await name.press("Enter");
			await expect(desk.card("renamed").getByRole("alert")).toBeVisible();
			await desk.file("Open Project");
			await expect(desk.dialog).toContainText(
				"Press Enter or Escape in the open field first.",
			);
			await desk.button("Cancel").click();
			await expect(name).toHaveValue(taken);
			await name.press("Escape");

			await chooseFile(page, path);
			await expect(desk.dialog).toContainText("clears its undo history");
			await desk.button("Cancel").click();
			await desk.shows(edited);
			expect(await saved()).toContain("renamed");
			await replaceProject(page, path);
			await desk.shows(before);
			await expect(page.locator('[data-history="undo"]')).toBeDisabled();
			await expect(page.getByLabel("File", { exact: true })).toBeFocused();
			await expect.poll(saved).not.toContain("renamed");

			await page.reload();
			await desk.file(opened);
			await desk.reopened(card);
			await desk.shows(before);
		},
		async possible({ desk, studio }) {
			await studio.open(desk, "full");
			await desk.page.getByLabel("File", { exact: true }).click();
			return (await desk.button("Open Project").count()) > 0;
		},
	},
	{
		title: "say why the project cannot be left while a change runs",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { page } = desk;
			const project = page.locator(".project-name");
			const opened = await project.innerText();
			const { length } = desk.asked;
			const release = await studio.runLong?.(desk);
			if (!release) throw Error("Expected an edit that takes a while.");
			await expect(desk.canvas).toHaveAttribute("data-stale", "true");
			const { asked } = desk;
			const before = asked.length;
			await desk.file("Bike trips");
			const reason = page.getByText(
				"A change is still running. Switch projects once it has finished.",
			);
			await expect(reason).toBeVisible();
			await expect(project).toHaveText(opened);
			expect(asked).toHaveLength(before);
			await release();
			await expect(desk.canvas).toHaveAttribute("data-stale", "false");
			await desk.file("Bike trips");
			await expect(project).toHaveText("Bike trips");
			await expect(reason).toHaveCount(0);
			// Only the question about running code can have come up, on Enso.
			expect(asked.length - length).toBeLessThanOrEqual(1);
		},
		async possible({ desk, studio }) {
			await studio.open(desk, "full");
			const ran = await desk.watchStale();
			const [value] = studio.argument.values;
			await desk.value(studio).fill(value);
			await desk.value(studio).press("Enter");
			await desk.expect(desk.value(studio)).toHaveValue(value);
			return ran();
		},
	},
	{
		title:
			"keep the focus where the user took it when leaving a changed argument",
		async run({ desk, studio, expect }) {
			await studio.open(desk, "full");
			const { page } = desk;
			const { card, argument, added, role, values, next, other } = studio.leave;
			if (added) {
				await desk.button(`Add argument to ${card}`).click();
				await desk.button(argument).click();
			}
			const field = desk
				.card(card)
				.getByRole(role, { name: RegExp(`^${argument}`) });
			const selector = desk
				.card(card)
				.getByRole("combobox", { name: argument, exact: true });
			/** Leave the field, and wait until the edit that this commits has ended. */
			async function leave(value: string, go: () => Promise<void>) {
				await go();
				await expect(desk.canvas).toHaveAttribute("data-stale", "false");
				await expect(field).toBeEnabled();
				await expect(field).toHaveValue(value);
			}
			await field.fill(values[0]);
			await leave(values[0], () => page.keyboard.press("Shift+Tab"));
			await expect(selector).toBeFocused();
			// The keys go on from there. Tab selects the text, so typing replaces it.
			await page.keyboard.press("Tab");
			await expect(field).toBeFocused();
			await page.keyboard.type(values[1]);
			await leave(values[1], () => page.keyboard.press("Tab"));
			await expect(desk.button(next)).toBeFocused();
			await page.keyboard.press("Shift+Tab");
			await expect(field).toBeFocused();

			// A click on a field of another card, which the edit also disables.
			const target = desk.value({ argument: other });
			const before = await target.inputValue();
			await page.keyboard.type(values[2]);
			await leave(values[2], () => target.click());
			await expect(target).toBeFocused();
			await page.keyboard.press("End");
			await page.keyboard.type("5");
			await expect(target).toHaveValue(`${before}5`);
			await page.keyboard.press("Escape");
			await expect(target).toHaveValue(before);
		},
	},
];

test("every listed skip and difference belongs to an interaction that checks it", () => {
	const key = ({ studio, interaction }: Skip) => `${studio} ${interaction}`;
	const excused = skips.map(key);
	expect(new Set(excused).size).toBe(excused.length);
	for (const { interaction } of [...skips, ...differences])
		expect(interactions[interaction - 1]).toBeDefined();
	for (const { studio, interaction } of differences)
		expect(excused).not.toContain(`${studio} ${interaction}`);
});

// The double stands in for the server unless the browser tests run against an engine.
for (const studio of [bike, structured, enso])
	test.describe(
		studio.name,
		enso === studio && !engine ? { tag: "@enso-double" } : {},
		() => {
			for (const [index, interaction] of interactions.entries()) {
				const number = index + 1;
				const skip = skips.find(
					(s) => s.studio === studio.name && s.interaction === number,
				);
				test(`${number}. ${interaction.title}`, async ({ page }) => {
					test.setTimeout(engine ? 300000 : 60000);
					const patient = expect.configure({
						timeout: engine ? 45000 : 10000,
					});
					// Fail at the step that is stuck, long before the test runs out of time.
					page.setDefaultTimeout(engine ? 60000 : 15000);
					await page.setViewportSize({ width: 1400, height: 1060 });
					const desk = new Desk(page, patient);
					const { behaves, finish } = judge(
						studio.name,
						number,
						differences,
						patient,
					);
					const context = { desk, studio, expect: patient, behaves };
					async function run() {
						await page.goto("/");
						if (!skip) {
							await interaction.run(context);
							finish();
							return;
						}
						const { possible } = interaction;
						if (!possible)
							throw Error("A skip needs a check that it still applies.");
						await skipped(skip, () => possible(context));
					}
					if (studio === enso && !engine) await serveDouble(page);
					await run();
					test.skip(!!skip, skip?.reason);
				});
			}
		},
	);
