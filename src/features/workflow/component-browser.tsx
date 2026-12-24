import {
	type ComponentInfo,
	componentRank,
	normalizeSearch,
} from "@analytics-studio/sdk";
import { Popover } from "@base-ui/react/popover";
import {
	type RefObject,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { nothingFocused } from "./window-focus";

export function useAnchor(
	dialog: RefObject<HTMLDialogElement | null>,
	trigger: RefObject<HTMLButtonElement | null>,
	active: boolean | "catalogue",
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
			if (active === "catalogue") {
				const beside =
					space < 370 &&
					innerHeight >= 510 &&
					rect.right + panel.offsetWidth + 22 <= innerWidth;
				// On short screens allow the picker to overlap its trigger.
				const overlay = !beside && space < 320;
				const height = beside || overlay ? innerHeight - 24 : space;
				panel.style.maxHeight = height + "px";
				panel.style.setProperty("--picker-room", height + "px");
				panel.style.height = "auto";
				panel.style.left =
					Math.max(
						12,
						Math.min(
							beside ? rect.right + 10 : rect.left,
							innerWidth - panel.offsetWidth - 12,
						),
					) + "px";
				const y = overlay
					? 12
					: beside
						? rect.top - panel.offsetHeight / 2
						: below >= above
							? rect.bottom + 10
							: rect.top - panel.offsetHeight - 10;
				const top = Math.max(
					12,
					Math.min(y, innerHeight - panel.offsetHeight - 12),
				);
				panel.style.top = top + "px";
				// Longer documentation replaces results without moving the dialog.
				panel.style.maxHeight = Math.min(height, innerHeight - top - 12) + "px";
				return;
			}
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
	name?: string;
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

function signature(item: Entry) {
	return (
		(item.inputs || "No arguments") +
		(item.component ? " → " + item.component.result : "")
	);
}
function description(item: Entry) {
	const c = item.component;
	return [
		c?.qualifiedName,
		c?.receiverType && "On " + c.receiverType,
		signature(item),
	]
		.filter(Boolean)
		.join("\n");
}
function ComponentHelp({
	item,
	container,
	disabled,
	ambiguous,
	onOpen,
}: {
	item: Entry;
	onOpen: () => void;
	container: RefObject<HTMLDivElement | null>;
	disabled: boolean;
	ambiguous: boolean;
}) {
	const summary = item.component?.documentation
		?.trim()
		.split(/\r?\n\s*\r?\n/)[0];
	return (
		<Popover.Root onOpenChange={(open) => open && onOpen()}>
			<Popover.Trigger
				className="component-help"
				disabled={disabled}
				aria-label={"Help for " + (item.name ?? item.label)}
			>
				<span aria-hidden="true">?</span>
			</Popover.Trigger>
			<Popover.Portal container={container} className="component-help-layer">
				<Popover.Positioner
					positionMethod="fixed"
					side="top"
					align="end"
					sideOffset={6}
					collisionPadding={12}
					className="component-help-position"
				>
					<Popover.Popup className="component-help-popup">
						<Popover.Title className="component-help-title">
							{item.name ?? item.label}
						</Popover.Title>
						{ambiguous && (
							<>
								{item.component && (
									<code>
										{item.component.qualifiedName}
										{item.component.receiverType && (
											<>
												<br />
												On {item.component.receiverType}
											</>
										)}
									</code>
								)}
								<code>
									{item.component?.compactSignature ?? signature(item)}
								</code>
							</>
						)}
						<Popover.Description>
							{summary || "No description available."}
						</Popover.Description>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
export function ComponentBrowser({
	more,
	initialCount,
	firstAdded,
	paging,
	onSearch,
	searchStatus,
	failed = false,
	loading = false,
	entries,
	disabled = false,
}: {
	entries: Entry[];
	/** Entries are on their way. The user can search already, but choose nothing. */
	loading?: boolean;
	more?: () => void;
	initialCount?: number;
	firstAdded?: string;
	paging?: boolean;
	onSearch?: (text: string, keys?: readonly string[]) => void;
	searchStatus?: string;
	/** The caller already explains why there are no results. */
	failed?: boolean;
	disabled?: boolean;
}) {
	const [query, search] = useState("");
	const [stars, setStars] = useState(readStars);
	const [view, setView] = useState("Suggested");
	const previewId = useId();
	const list = useRef<HTMLDivElement>(null);

	const term = normalizeSearch(query);

	const [active, highlight] = useState<string>();
	const touch = useRef<string | undefined>(undefined);
	// Help identifies a component without choosing it for a later search.
	const helped = useRef<string | undefined>(undefined);
	const key = (item: Entry) => item.component?.key ?? item.id;
	const category = (item: Entry) => item.component?.category ?? "Other";
	const group = (item: Entry) =>
		"group:" + (item.component?.groupId ?? category(item));
	const initial = entries.slice(0, initialCount);
	const ranked = initial.some((e) => e.component?.suggestedRank != null);
	const groups = new Map<string, string>();
	if (ranked) groups.set("Suggested", "Suggested");
	groups.set("All", "All");
	groups.set("Favourites", "Favourites");
	for (const e of initial.sort(
		(a, b) =>
			(a.component?.groupOrder ?? Infinity) -
			(b.component?.groupOrder ?? Infinity),
	)) {
		if (category(e)) groups.set(group(e), category(e));
	}
	const current = groups.has(view) ? view : "All";
	const rail = useRef<HTMLDivElement>(null);
	const [edges, setEdges] = useState({ left: false, right: false });
	const groupNames = JSON.stringify([...groups]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Reveal the active category after filtering, changing groups or resizing.
	useLayoutEffect(() => {
		const el = rail.current;
		if (!el) return;
		function measure() {
			if (!el) return;
			const left = el.scrollLeft > 1,
				right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
			setEdges((old) =>
				old.left === left && old.right === right ? old : { left, right },
			);
		}
		function reveal() {
			if (!el) return;
			const item = el.querySelector<HTMLElement>('[aria-pressed="true"]');
			if (item && el.scrollWidth > el.clientWidth) {
				const box = el.getBoundingClientRect(),
					r = item.getBoundingClientRect();
				if (r.left < box.left + 22)
					el.scrollLeft += Math.floor(r.left - box.left) - 22;
				else if (r.right > box.right - 22)
					el.scrollLeft += Math.ceil(r.right - box.right) + 22;
			}
			measure();
		}
		reveal();
		el.addEventListener("scroll", measure);
		const observer =
			typeof ResizeObserver !== "undefined"
				? new ResizeObserver(reveal)
				: undefined;
		observer?.observe(el);
		return () => {
			el.removeEventListener("scroll", measure);
			observer?.disconnect();
		};
	}, [current, groupNames, !!term]);
	function arrow(direction: -1 | 1) {
		if (!edges.left && !edges.right) return null;
		const back = direction === -1;
		return (
			<button
				type="button"
				className="category-arrow"
				tabIndex={term && matches.length ? -1 : undefined}
				aria-label={back ? "Previous categories" : "Next categories"}
				disabled={disabled}
				aria-disabled={!(back ? edges.left : edges.right)}
				onClick={() => {
					if (!(back ? edges.left : edges.right)) return;
					const el = rail.current;
					if (el)
						el.scrollLeft += direction * Math.max(80, el.clientWidth - 64);
				}}
			>
				<svg
					width="16"
					height="16"
					viewBox="0 0 16 16"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.6"
					strokeLinecap="round"
					strokeLinejoin="round"
					aria-hidden="true"
				>
					<path d={back ? "M10 3 5 8l5 5" : "m6 3 5 5-5 5"} />
				</svg>
			</button>
		);
	}
	const results = entries.flatMap((item) => {
		if (term) {
			const c = item.component;
			const rank = componentRank(item.name ?? item.label, c, term);
			return Number.isFinite(rank) ? [{ item, rank }] : [];
		}
		const starred = stars.includes(key(item));
		if (current === "Suggested")
			return item.component?.suggestedRank == null
				? []
				: [{ item, rank: item.component.suggestedRank }];
		if (
			current === "Favourites"
				? !starred
				: current !== "All" && current !== group(item)
		)
			return [];
		return [{ item, rank: starred ? -1 : 0 }];
	});
	const matches = results.sort((a, b) => a.rank - b.rank).map((r) => r.item);
	const pagingFocus = useRef(false);
	useLayoutEffect(() => {
		if (paging || !pagingFocus.current) return;
		pagingFocus.current = false;
		const pane = list.current;
		if (
			!pane ||
			(!nothingFocused() &&
				document.activeElement !== pane.querySelector(".more-results"))
		)
			return;
		if (searchStatus && more) return;
		const index = matches.findIndex((item) => item.id === firstAdded);
		const target =
			pane.querySelectorAll<HTMLButtonElement>(".component-choice")[index];
		(target ?? pane.querySelector("input"))?.focus();
	}, [paging, firstAdded, matches, searchStatus, more]);
	const selectedIndex = Math.max(
		0,
		matches.findIndex((item) => item.id === active),
	);
	const selected = matches[selectedIndex];
	// biome-ignore lint/correctness/useExhaustiveDependencies: Filter and selection changes can move a row even when its index stays the same. Hover must leave manual scrolling alone.
	useLayoutEffect(() => {
		const pane = list.current?.querySelector<HTMLElement>(".component-results");
		const row = pane?.children[selectedIndex];
		if (!pane || !row) return;
		const box = pane.getBoundingClientRect();
		const item = row.getBoundingClientRect();
		if (item.top < box.top)
			pane.scrollTop += Math.floor(item.top - box.top) - 4;
		else if (item.bottom > box.bottom)
			pane.scrollTop += Math.ceil(item.bottom - box.bottom) + 4;
	}, [term, current, selectedIndex, selected?.id]);

	const names = new Set<string>(),
		ambiguous = new Set<string>();
	for (const item of matches) {
		const name = item.name ?? item.label;
		if (names.has(name)) ambiguous.add(name);
		names.add(name);
	}
	const matched = matches.length > 0;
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
			<div className="catalogue-search">
				<svg
					width="16"
					height="16"
					viewBox="0 0 16 16"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.6"
					aria-hidden="true"
				>
					<circle cx="6.5" cy="6.5" r="5" />
					<path d="m10 10 5 5" />
				</svg>
				<input
					disabled={disabled}
					type="search"
					maxLength={256}
					aria-label="Search operations"
					placeholder="Search by name or alias"
					value={query}
					onChange={(e) => {
						search(e.target.value);
						const value = normalizeSearch(e.target.value)
							? e.target.value.trim()
							: "";
						onSearch?.(
							value,
							!value && current === "Favourites" ? stars : undefined,
						);
					}}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Escape") {
							e.preventDefault();
							e.currentTarget.closest("dialog")?.close();
							return;
						}
						if (e.key === "ArrowUp") {
							e.preventDefault();
							rail.current
								?.querySelector<HTMLButtonElement>(".category-choice")
								?.focus();
							return;
						}
						if (e.key === "Enter" || e.key === "ArrowDown") {
							e.preventDefault();
							if (e.key === "Enter") selected?.select();
							else
								list.current
									?.querySelector<HTMLButtonElement>(".component-choice")
									?.focus();
						}
					}}
				/>
				{!loading && (
					<small>
						{matches.length}
						{more ? "+" : ""}{" "}
						{matches.length === 1 && !more ? "result" : "results"}
					</small>
				)}
			</div>
			<div className="component-layout">
				<div className="category-strip">
					{arrow(-1)}
					<div className="catalogue-groups" ref={rail}>
						{[...groups].map(([group, label]) => (
							<button
								className="category-choice"
								tabIndex={term && matched ? -1 : undefined}
								onKeyDown={(e) => {
									if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
										e.preventDefault();
										const next =
											e.key === "ArrowLeft"
												? e.currentTarget.previousElementSibling
												: e.currentTarget.nextElementSibling;
										if (next instanceof HTMLButtonElement) next.focus();
									} else if (e.key === "ArrowDown") {
										e.preventDefault();
										list.current?.querySelector("input")?.focus();
									}
								}}
								disabled={disabled}
								type="button"
								key={group}
								aria-pressed={!term && group === current}
								onClick={() => {
									search("");
									setView(group);
									onSearch?.("", group === "Favourites" ? stars : undefined);
								}}
							>
								{group.startsWith("group:") && <i aria-hidden="true" />}
								{group === "Favourites" && (
									<span aria-hidden="true" className="catalogue-favourite" />
								)}
								{label}
							</button>
						))}
					</div>
					{arrow(1)}
				</div>
				<div className="component-results">
					{matches.map((item, index) => {
						const starred = stars.includes(key(item));
						const name = item.name ?? item.label;
						const focusItem = () => {
							highlight(item.id);
						};
						const choice = (
							<button
								className="component-choice"
								onFocus={focusItem}
								disabled={disabled}
								type="button"
								aria-label={item.label}
								aria-describedby={`${previewId}-${index}`}
								onPointerDown={(e) => {
									touch.current =
										e.pointerType === "touch" &&
										ambiguous.has(name) &&
										active !== item.id &&
										helped.current !== item.id
											? item.id
											: undefined;
								}}
								onClick={(e) => {
									if (e.detail && touch.current === item.id) {
										touch.current = undefined;
										highlight(item.id);
										return;
									}
									item.select();
								}}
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
								{name}
							</button>
						);
						return (
							<div
								className="component-row"
								key={item.id}
								data-selected={selected === item}
							>
								{choice}
								<span hidden id={previewId + "-" + index}>
									{description(item)}
								</span>
								{selected === item && (
									<ComponentHelp
										key={JSON.stringify([term, current, item.id])}
										item={item}
										container={list}
										disabled={disabled}
										ambiguous={ambiguous.has(name)}
										onOpen={() => {
											helped.current = item.id;
										}}
									/>
								)}
								<button
									disabled={disabled}
									type="button"
									className="component-star"
									onFocus={focusItem}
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
					{more && (
						<button
							className="more-results"
							type="button"
							disabled={disabled}
							aria-disabled={paging}
							onClick={(e) => {
								if (paging) return;
								pagingFocus.current =
									e.currentTarget === document.activeElement;
								more();
							}}
						>
							{searchStatus ? "Retry search" : "Show more results"}
						</button>
					)}
					{paging && <p role="status">Loading more…</p>}
					{loading && <p role="status">Loading components…</p>}
					{searchStatus && <p role="status">{searchStatus}</p>}
					{!matches.length && !more && !searchStatus && !failed && !loading && (
						<p role="status">
							{term
								? "No matching operations"
								: current === "Favourites"
									? "Star a component to see it here."
									: "Search for a component."}
						</p>
					)}
				</div>
			</div>
			<footer className="catalogue-footer">
				<span>↑ Categories　↓ Results</span>
				<span>Enter　Select</span>
				<span>Esc　Close</span>
			</footer>
		</div>
	);
}
