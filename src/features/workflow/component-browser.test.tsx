import { render, screen } from "@testing-library/react";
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
