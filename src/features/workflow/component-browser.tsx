import type { ComponentInfo } from "@analytics-studio/sdk";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

export function useAnchor(
	dialog: RefObject<HTMLDialogElement | null>,
	trigger: RefObject<HTMLButtonElement | null>,
	active: boolean,
) {
	useLayoutEffect(() => {
		const panel = dialog.current,
			anchor = trigger.current;
		if (typeof ResizeObserver === "undefined" || !active || !panel || !anchor)
			return;
		function place() {
			if (!panel?.open || !anchor) return;
			const rect = anchor.getBoundingClientRect();
			const { offsetWidth: w, offsetHeight: h } = panel;
			const below = rect.bottom + 10;
			const y =
				below + h <= innerHeight - 12 || rect.top < innerHeight - rect.bottom
					? below
					: rect.top - h - 10;
			panel.style.left =
				Math.max(12, Math.min(rect.left, innerWidth - w - 12)) + "px";
			panel.style.top = Math.max(12, Math.min(y, innerHeight - h - 12)) + "px";
		}
		place();
		const resize = new ResizeObserver(place);
		resize.observe(panel);
		window.addEventListener("resize", place);
		window.addEventListener("scroll", place, true);
		return () => {
			resize.disconnect();
			window.removeEventListener("resize", place);
			window.removeEventListener("scroll", place, true);
		};
	}, [dialog, trigger, active]);
}

type Entry = {
	id: string;
	label: string;
	inputs: string;
	component?: ComponentInfo;
	select: () => void;
};
const storageKey = "studio.favourites";
function readStars(): string[] {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
		if (Array.isArray(saved)) return saved.filter((v) => typeof v === "string");
	} catch {}
	return [];
}

export function ComponentBrowser({
	entries,
	inline = false,
}: {
	entries: Entry[];
	inline?: boolean;
}) {
	const [query, search] = useState("");
	const [stars, setStars] = useState(readStars);
	const [view, setView] = useState("Suggested");
	const list = useRef<HTMLDivElement>(null);
	const term = query.trim().toLowerCase();
	const key = (item: Entry) => item.component?.key ?? item.id;
	const category = (item: Entry) => item.component?.category ?? "Other";
	const groups = [...new Set(entries.map(category))];
	const matches = entries.filter((item) =>
		term
			? [item.label, category(item), ...(item.component?.aliases ?? [])].some(
					(s) => s.toLowerCase().includes(term),
				)
			: view === "Favourites"
				? stars.includes(key(item))
				: view === "Suggested" || category(item) === view,
	);
	function toggle(id: string) {
		const next = stars.includes(id)
			? stars.filter((v) => v !== id)
			: [...stars, id];
		setStars(next);
		try {
			localStorage.setItem(storageKey, JSON.stringify(next));
		} catch {}
	}
	return (
		<div
			className="catalogue"
			ref={list}
			data-empty={!matches.length || undefined}
		>
			<input
				type="search"
				aria-label="Search operations"
				placeholder="Search by name or alias"
				value={query}
				onChange={(e) => search(e.target.value)}
				onKeyDown={(e) => {
					if (e.nativeEvent.isComposing) return;
					if (e.key === "Escape") {
						e.preventDefault();
						e.currentTarget.closest("dialog")?.close();
						return;
					}
					if (e.key === "Enter" || e.key === "ArrowDown") {
						e.preventDefault();
						if (e.key === "Enter") matches[0]?.select();
						else
							list.current
								?.querySelector<HTMLButtonElement>(".component-choice")
								?.focus();
					}
				}}
			/>
			{!term && (
				<div className="catalogue-groups">
					{["Suggested", "Favourites", ...groups].map((group) => (
						<button
							className="category-choice"
							type="button"
							key={group}
							aria-pressed={group === view}
							onClick={() => setView(group)}
						>
							{group}
						</button>
					))}
				</div>
			)}
			{matches.map((item) => {
				const starred = stars.includes(key(item));
				return (
					<div className="component-row" key={item.id}>
						<button
							className="component-choice"
							type="button"
							aria-label={item.label}
							onClick={item.select}
							onKeyDown={(e) => {
								if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
								e.preventDefault();
								const items = Array.from(
									list.current?.querySelectorAll<HTMLButtonElement>(
										".component-choice",
									) ?? [],
								);
								const target =
									items[
										items.indexOf(e.currentTarget) +
											(e.key === "ArrowDown" ? 1 : -1)
									];
								if (target) target.focus();
								else if (e.key === "ArrowUp")
									list.current?.querySelector("input")?.focus();
							}}
						>
							<strong>{item.label}</strong>
							<small>
								{item.inputs || "No arguments"}
								{item.component && " → " + item.component.result}
							</small>
						</button>
						<button
							type="button"
							className="component-star"
							aria-pressed={starred}
							aria-label={"Favourite " + item.label}
							onClick={() => toggle(key(item))}
						>
							{starred ? "★" : "☆"}
						</button>
					</div>
				);
			})}
			{!matches.length && (
				<p role="status">
					{term ? "No matching operations" : "Star a component to see it here."}
				</p>
			)}
			{inline && matches.length > 0 && (
				<p className="text-muted text-xs">Configure this connection below.</p>
			)}
		</div>
	);
}
