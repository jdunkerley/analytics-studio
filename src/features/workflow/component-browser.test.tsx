import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ComponentBrowser } from "./component-browser";

afterEach(() => {
	vi.restoreAllMocks();
	localStorage.removeItem("studio.favourites");
});
function setup() {
	const select = vi.fn();
	const entries = ["First", "Second"].map((label) => ({
		id: label,
		label,
		inputs: "Value",
		select,
	}));
	render(<ComponentBrowser entries={entries} />);
	return {
		user: userEvent.setup(),
		select,
		search: screen.getByRole("searchbox"),
	};
}

it.each(["invalid", "{}", "null"])(
	"ignores malformed favourites %s",
	async (value) => {
		localStorage.setItem("studio.favourites", value);
		const { user } = setup();
		await user.click(screen.getByRole("button", { name: "Favourites" }));
		expect(screen.getByRole("status").textContent).toContain(
			"Star a component",
		);
	},
);

it("ranks starred suggestions when storage is unavailable", async () => {
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw Error("blocked");
	});
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw Error("blocked");
	});
	const { user, search } = setup();
	await user.click(screen.getByRole("button", { name: "Favourite Second" }));
	await user.click(search);
	await user.keyboard("{ArrowDown}");
	expect(document.activeElement).toBe(
		screen.getByRole("button", { name: "Second" }),
	);
	await user.keyboard("{ArrowUp}");
	expect(document.activeElement).toBe(search);
});

it("searches fallback categories and ignores Enter on an empty result", async () => {
	const { user, search, select } = setup();
	await user.type(search, "other");
	expect(screen.getByRole("button", { name: "First" })).toBeTruthy();
	await user.type(search, "x{Enter}");
	expect(screen.getByRole("status").textContent).toContain("No matching");
	expect(select).not.toHaveBeenCalled();
});
it("shows ranked names, ordered categories and one keyboard preview", async () => {
	const user = userEvent.setup();
	const entries = ["drop_rows", "row_count", "count"].map((label, i) => ({
		label: label + " · from trips",
		name: label,
		id: label,
		inputs: "input " + i,
		select: vi.fn(),
		component: {
			key: label,
			category: ["Rows", "Metadata", ""][i] ?? "",
			groupOrder: 2 - i,
			aliases: ["length"],
			result: "Table",
			suggestedRank: i === 2 ? undefined : 1 - i,
		},
	}));
	render(<ComponentBrowser entries={entries} />);
	const names = () =>
		Array.from(
			document.querySelectorAll(".component-choice"),
			(e) => e.textContent,
		);
	expect(names()).toEqual(["row_count", "drop_rows"]);
	expect(
		Array.from(
			document.querySelectorAll(".category-choice"),
			(e) => e.textContent,
		),
	).toEqual(["Suggested", "All", "Favourites", "Metadata", "Rows"]);
	const search = screen.getByRole("searchbox");
	await user.click(search);
	await user.keyboard("{ArrowDown}{ArrowDown}");
	expect(
		document.querySelector(".component-row[data-selected=true] [hidden]")
			?.textContent,
	).toContain("input 0");
	await user.type(search, "count");
	expect(names()[0]).toBe("count");
	await user.clear(search);
	await user.type(search, "row count");
	expect(names()[0]).toBe("row_count");
	await user.clear(search);
	await user.type(search, "rwcnt{Enter}");
	expect(entries[1]?.select).toHaveBeenCalledOnce();
});
it("opens only the short description on the selected row and returns focus on Escape", async () => {
	render(
		<ComponentBrowser
			entries={[
				{
					id: "take",
					label: "take",
					inputs: "range: Standard.Base.Numbers.Integer",
					select: vi.fn(),
					component: {
						qualifiedName: "Standard.Table.Table.take",
						compactSignature: "range: Integer → Table",
						key: "take",
						category: "Selections",
						result: "Standard.Table.Table.Table",
						documentation: "Keep rows.\n\nDetails",
						aliases: [],
					},
				},
			]}
		/>,
	);
	const user = userEvent.setup();
	expect(document.querySelector(".component-details")).toBeNull();
	expect(screen.queryByText("Keep rows.")).toBeNull();
	const help = screen.getByRole("button", { name: "Help for take" });
	expect(help.closest(".component-row")?.getAttribute("data-selected")).toBe(
		"true",
	);
	await user.click(help);
	expect(await screen.findByText("Keep rows.")).toBeTruthy();
	expect(screen.queryByText("Details")).toBeNull();
	await user.keyboard("{Escape}");
	expect(screen.queryByText("Keep rows.")).toBeNull();
	expect(document.activeElement).toBe(help);
});

function browserCases(labels: string[]) {
	const entries = labels.map((label, i) => ({
		id: String(i),
		label,
		inputs: "value " + i,
		select: vi.fn(),
		component: {
			key: String(i),
			qualifiedName: "Standard.Table.Table." + label,
			aliases: ["Standard.Table.Table.Table", "Standard.Table.Table"],
			category: "Selections",
			result: "Table",
		},
	}));
	render(<ComponentBrowser entries={entries} />);
	return {
		entries,
		user: userEvent.setup(),
		search: screen.getByRole("searchbox"),
	};
}
it("does not fuzzy match a receiver path", async () => {
	const { entries, user, search } = browserCases(["take", "drop"]);
	await user.type(search, "date{Enter}");
	expect(screen.getByRole("status").textContent).toContain("No matching");
	expect(entries[0]?.select).not.toHaveBeenCalled();
	await user.clear(search);
	await user.type(search, "table.take");
	expect(screen.getByRole("button", { name: "take" })).toBeTruthy();
});
it("uses the top search result on Enter even after crossing another row", async () => {
	const { entries, user, search } = browserCases(["cross_join", "join"]);
	await user.hover(screen.getByRole("button", { name: "cross_join" }));
	await user.type(search, "join");
	await user.hover(screen.getByRole("button", { name: "cross_join" }));
	await user.keyboard("{Enter}");
	expect(entries[1]?.select).toHaveBeenCalledOnce();
	expect(entries[0]?.select).not.toHaveBeenCalled();
});
it("lets touch users inspect a different overload before accepting it", async () => {
	const { entries, user } = browserCases(["join", "join"]);
	const target = screen.getAllByRole("button", { name: "join" })[1];
	if (!target) throw Error("Missing second overload");
	await user.pointer({ keys: "[TouchA]", target });
	expect(
		document.querySelector(".component-row[data-selected=true] [hidden]")
			?.textContent,
	).toContain("value 1");
	expect(entries[1]?.select).not.toHaveBeenCalled();
	await user.pointer({ keys: "[TouchA]", target });
	expect(entries[1]?.select).toHaveBeenCalledOnce();
});
it("needs a second tap even on the overload highlighted by default", async () => {
	const { entries, user } = browserCases(["join", "join", "take"]);
	const [target] = screen.getAllByRole("button", { name: "join" });
	if (!target) throw Error("Missing overload");
	await user.pointer({ keys: "[TouchA]", target });
	expect(entries[0]?.select).not.toHaveBeenCalled();
	await user.pointer({ keys: "[TouchA]", target });
	expect(entries[0]?.select).toHaveBeenCalledOnce();
	// A name that appears once has nothing to compare.
	await user.pointer({
		keys: "[TouchA]",
		target: screen.getByRole("button", { name: "take" }),
	});
	expect(entries[2]?.select).toHaveBeenCalledOnce();
});
it("uses the top search result on Enter after opening help on another row", async () => {
	const { entries, user, search } = browserCases(["cross_join", "join"]);
	await user.click(screen.getByRole("button", { name: "Help for cross_join" }));
	await screen.findByText("No description available.");
	await user.keyboard("{Escape}");
	await user.type(search, "join{Enter}");
	expect(entries[1]?.select).toHaveBeenCalledOnce();
	expect(entries[0]?.select).not.toHaveBeenCalled();
});
it("counts opening help as inspecting a same-name component", async () => {
	const { entries, user } = browserCases(["join", "join"]);
	const touch = (target: Element) => user.pointer({ keys: "[TouchA]", target });
	await touch(screen.getByRole("button", { name: "Help for join" }));
	await screen.findByText("No description available.");
	await user.keyboard("{Escape}");
	expect(entries[0]?.select).not.toHaveBeenCalled();
	const [row] = screen.getAllByRole("button", { name: "join" });
	if (!row) throw Error("Missing overload");
	await touch(row);
	expect(entries[0]?.select).toHaveBeenCalledOnce();
});
it("tells apart same-name components in help by their full name and receiver", async () => {
	const entry = (module: string, label: string) => ({
		id: module + label,
		label,
		inputs: "",
		select: vi.fn(),
		component: {
			key: module + label,
			qualifiedName: module + "." + label,
			receiverType: "Standard.Table.Table.Table",
			compactSignature: "No arguments → Table",
			aliases: [],
			category: "Selections",
			result: "Table",
			documentation: "Joins rows.",
		},
	});
	render(
		<ComponentBrowser
			entries={[
				entry("First.Tools", "join"),
				entry("Second.Tools", "join"),
				entry("Third.Tools", "take"),
			]}
		/>,
	);
	const user = userEvent.setup();
	const help = async (name: string) => {
		await user.click(screen.getByRole("button", { name: "Help for " + name }));
		await screen.findByText("Joins rows.");
		const text = document.querySelector(".component-help-popup")?.textContent;
		await user.keyboard("{Escape}");
		return text;
	};
	const rows = screen.getAllByRole("button", { name: "join" });
	act(() => rows[0]?.focus());
	expect(await help("join")).toContain("First.Tools.join");
	act(() => rows[1]?.focus());
	const second = await help("join");
	expect(second).toContain("Second.Tools.join");
	expect(second).toContain("On Standard.Table.Table.Table");
	act(() => screen.getByRole("button", { name: "take" }).focus());
	expect(await help("take")).not.toContain("Third.Tools");
});
it("shows the corresponding details when tabbing between stars", async () => {
	const { user } = browserCases(["take", "drop"]);
	await user.click(screen.getByRole("button", { name: "Favourite drop" }));
	expect(
		document.querySelector(".component-row[data-selected=true] [hidden]")
			?.textContent,
	).toContain("value 1");
});

it("keeps help and Enter on the same overload during hover", async () => {
	const { entries, user, search } = browserCases(["join", "join"]);
	await user.click(search);
	const other = screen.getAllByRole("button", { name: "join" })[1];
	if (!other) throw Error("Missing overload");
	await user.hover(other);
	expect(
		screen
			.getByRole("button", { name: "Help for join" })
			.closest(".component-row")
			?.querySelector("[hidden]")?.textContent,
	).toContain("value 0");
	await user.keyboard("{Enter}");
	expect(entries[0]?.select).toHaveBeenCalledOnce();
});
it("preserves qualified text when a provider supplies no short signature", () => {
	render(
		<ComponentBrowser
			entries={[
				{
					id: "test",
					label: "test",
					inputs: "Standard.Not.Enso",
					select: vi.fn(),
				},
			]}
		/>,
	);
	expect(document.querySelector(".component-row [hidden]")?.textContent).toBe(
		"Standard.Not.Enso",
	);
});

it("ranks a name prefix above Standard module paths", async () => {
	const { user, search, entries } = browserCases(["take", "drop", "stack"]);
	await user.type(search, "st{Enter}");
	expect(entries[2]?.select).toHaveBeenCalledOnce();
});

it.each(["filter rows", "filter ro"])(
	"ranks a documented alias ahead of a fuzzy name for %s",
	async (query) => {
		const entries = ["filter_blank_rows", "filter"].map((label, i) => ({
			label,
			id: label,
			inputs: "",
			select: vi.fn(),
			component: {
				key: label,
				aliases: i ? ["filter rows"] : [],
				category: "Selections",
				result: "Table",
			},
		}));
		render(<ComponentBrowser entries={entries} />);
		await userEvent
			.setup()
			.type(screen.getByRole("searchbox"), query + "{Enter}");
		expect(entries[1]?.select).toHaveBeenCalledOnce();
	},
);
it("keeps a focused operation when its category still contains it", async () => {
	const { user, search, entries } = browserCases(["take", "drop"]);
	await user.click(search);
	await user.keyboard("{ArrowDown}{ArrowDown}");
	await user.click(screen.getByRole("button", { name: "Selections" }));
	expect(
		document.querySelector(".component-row[data-selected=true] [hidden]")
			?.textContent,
	).toContain("value 1");
	await user.click(search);
	await user.keyboard("{Enter}");
	expect(entries[1]?.select).toHaveBeenCalledOnce();
});

it("restores favourite lookup for underscore-only search", async () => {
	const user = userEvent.setup(),
		onSearch = vi.fn();
	localStorage.setItem("studio.favourites", JSON.stringify(["one"]));
	render(<ComponentBrowser entries={[]} onSearch={onSearch} />);
	await user.click(screen.getByRole("button", { name: "Favourites" }));
	await user.type(screen.getByRole("searchbox"), "___");
	expect(onSearch).toHaveBeenLastCalledWith("", ["one"]);
});

it("keeps the rail and count during search and shows help only on the active row", async () => {
	const { entries, user, search } = browserCases(["take", "drop"]);
	await user.type(search, "dro");
	expect(screen.getByText("1 result")).toBeTruthy();
	await user.click(screen.getByRole("button", { name: "Selections" }));
	expect(search.getAttribute("value")).toBe("");
	expect(screen.getByText("2 results")).toBeTruthy();
	await user.click(search);
	await user.keyboard("{ArrowDown}{ArrowDown}");
	expect(screen.queryByRole("button", { name: "Help for take" })).toBeNull();
	await user.click(screen.getByRole("button", { name: "Help for drop" }));
	expect(await screen.findByText("No description available.")).toBeTruthy();
	expect(entries[1]?.select).not.toHaveBeenCalled();
});

it("tabs directly into filtered results with the category rail still available", async () => {
	const { user, search } = browserCases(["take", "drop"]);
	await user.type(search, "drop");
	await user.tab();
	expect(document.activeElement).toBe(
		screen.getByRole("button", { name: "drop" }),
	);
	await user.tab({ shift: true });
	expect(document.activeElement).toBe(search);
});

it("reaches categories from a matching search and switches by keyboard", async () => {
	const { user, search } = browserCases(["take", "drop"]);
	await user.type(search, "drop");
	expect(screen.queryByRole("button", { name: "Next categories" })).toBeNull();
	await user.keyboard("{ArrowUp}{ArrowRight}{ArrowRight}");
	expect(document.activeElement).toBe(
		screen.getByRole("button", { name: "Selections" }),
	);
	await user.keyboard("{Enter}");
	expect(screen.getByRole("button", { name: "take" })).toBeTruthy();
});
