import type { ComponentInfo } from "@analytics-studio/sdk";
import {
	type RefObject,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";

export function useAnchor(
	dialog: RefObject<HTMLDialogElement | null>,
	trigger: RefObject<HTMLButtonElement | null>,
	active: boolean,
) {
	useLayoutEffect(() => {
		const panel = dialog.current,
			anchor = trigger.current;
		if (!active || !panel || !anchor) return;
		panel.setAttribute("closedby", "any");
		// Base placement on the trigger, never on the changing result count.
		function place(event?: Event) {
			if (
				!panel?.open ||
				!anchor ||
				(event?.target instanceof Node && panel.contains(event.target))
			)
				return;
			const rect = anchor.getBoundingClientRect();
			const above = Math.min(innerHeight - 24, rect.top - 22);
			const below = Math.min(innerHeight - 24, innerHeight - rect.bottom - 22);
			const space = Math.max(above, below);
			panel.style.maxHeight = space + "px";
			panel.style.left =
				Math.max(12, Math.min(rect.left, innerWidth - panel.offsetWidth - 12)) +
				"px";
			// Reserve a stable height above the trigger so the search field stays put.
			panel.style.height = above > below ? Math.min(space, 390) + "px" : "auto";
			panel.style.top =
				(above > below
					? 12 + space - panel.offsetHeight
					: innerHeight - 12 - space) + "px";
		}
		place();
		window.addEventListener("resize", place);
		window.addEventListener("scroll", place, true);
		return () => {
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
	disabled = false,
	onMatch,
}: {
	entries: Entry[];
	disabled?: boolean;
	onMatch?: (matched: boolean) => void;
}) {
	const [query, search] = useState("");
	const [stars, setStars] = useState(readStars);
	const [view, setView] = useState("Suggested");
	const previewId = useId();
	const list = useRef<HTMLDivElement>(null);
	const term = query.trim().toLowerCase();
	const key = (item: Entry) => item.component?.key ?? item.id;
	const category = (item: Entry) => item.component?.category ?? "Other";
	const groups = [...new Set(entries.map(category))];
	const matches = entries.filter((item) =>
		term
			? [
					item.label,
					category(item),
					item.component?.qualifiedName ?? "",
					...(item.component?.aliases ?? []),
				].some((s) => s.toLowerCase().includes(term))
			: view === "Favourites"
				? stars.includes(key(item))
				: view === "Suggested" || category(item) === view,
	);
	if (!term && view === "Suggested") {
		const rank = (entry: Entry) => Number(stars.includes(key(entry)));
		matches.sort((a, b) => rank(b) - rank(a));
	}
	const matched = matches.length > 0;
	useLayoutEffect(() => {
		onMatch?.(matched);
	}, [matched, onMatch]);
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
		<div className="catalogue" ref={list}>
			<input
				disabled={disabled}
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
							disabled={disabled}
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
			{matches.map((item, index) => {
				const starred = stars.includes(key(item));
				const fullName = item.component?.qualifiedName;
				const receiver = item.component?.receiverType;
				const choice = (
					<button
						className="component-choice"
						disabled={disabled}
						type="button"
						aria-label={item.label}
						aria-describedby={`${previewId}-${index}`}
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
						<small id={`${previewId}-${index}`}>
							{fullName && <span className="block truncate">{fullName}</span>}
							{receiver && (
								<span className="block break-all">On {receiver}</span>
							)}
							{item.inputs || "No arguments"}
							{item.component && " → " + item.component.result}
							{item.component?.documentation && (
								<span className="block line-clamp-2 whitespace-pre-wrap">
									{item.component.documentation}
								</span>
							)}
						</small>
					</button>
				);
				return (
					<div className="component-row" key={item.id}>
						{fullName ? (
							<Tooltip>
								<TooltipTrigger render={choice} />
								<TooltipContent container={list}>
									{fullName} {receiver} {item.inputs}
								</TooltipContent>
							</Tooltip>
						) : (
							choice
						)}
						<button
							disabled={disabled}
							type="button"
							className="component-star"
							aria-describedby={`${previewId}-${index}`}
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
		</div>
	);
}
