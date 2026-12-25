import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { StudioProvider } from "@/studio-providers";
import { ChartNoAxesCombined, Monitor, Moon, Sun } from "@/ui/icons";
import { useProblem } from "@/ui/problem";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/ui/select";

/** The entry that is chosen in File. */
export const ActiveProvider = createContext<StudioProvider | undefined>(
	undefined,
);
/** What keeps the user from leaving: a change that runs, an open name or expression, or
 * other work that is not confirmed. That one says `what` in the words of the question. */
export type Unfinished =
	| { readonly kind: "running" | "field" }
	| { readonly kind: "edit"; readonly what: string };
interface Leaving {
	/** Asks the user, if necessary, before another project is shown. Only set while there is
	 * work that is not finished. False means that the user stays, and "busy" that something
	 * runs, which nobody can leave. */
	current: (() => boolean | "busy") | null;
	/** Set this before `current`, which tells the subscribers. */
	work?: Unfinished;
	subscribe(listener: () => void): () => void;
}
/** Null for a project that is not on show. */
export const LeaveGuard = createContext<Leaving | null>(null);
export function createLeaving(): Leaving {
	const listeners = new Set<() => void>();
	let ask: Leaving["current"] = null;
	return {
		get current() {
			return ask;
		},
		set current(next) {
			ask = next;
			for (const listener of listeners) listener();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}
const never = () => () => {};
/** What is not finished in the project on show, without asking the user anything. */
export function useUnfinished() {
	const leaving = useContext(LeaveGuard);
	return useSyncExternalStore(leaving?.subscribe ?? never, () =>
		leaving?.current ? leaving.work : undefined,
	);
}
/** Where the project puts its entries of the File menu. Null while another one covers it. */
export const FileSlot = createContext<HTMLDivElement | null>(null);
/** Where the project puts its entries of the Edit menu. Null while it has no place there,
 * because another project covers it. Undefined without a menu, as in tests of a canvas. */
export const EditSlot = createContext<HTMLDivElement | null | undefined>(
	undefined,
);
/** Give the focus to the menu that holds this slot. */
export function focusMenu(slot: HTMLElement | null) {
	slot?.closest("details")?.querySelector("summary")?.focus();
}
function Menu({ name, children }: { name: string; children: ReactNode }) {
	const root = useRef<HTMLDetailsElement>(null);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		function closeOutside(event: Event) {
			if (event.target instanceof Node && !root.current?.contains(event.target))
				el?.removeAttribute("open");
		}
		function choose(event: MouseEvent) {
			if (
				event.target instanceof Element &&
				event.target.closest("button:enabled") &&
				root.current
			) {
				root.current.open = false;
				root.current.querySelector("summary")?.focus();
			}
		}
		el.addEventListener("click", choose, true);
		document.addEventListener("pointerdown", closeOutside);
		document.addEventListener("focusin", closeOutside);
		return () => {
			el.removeEventListener("click", choose, true);
			document.removeEventListener("pointerdown", closeOutside);
			document.removeEventListener("focusin", closeOutside);
		};
	}, []);
	return (
		<details
			className="studio-menu"
			ref={root}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.currentTarget.open = false;
					event.currentTarget.querySelector("summary")?.focus();
				}
			}}
		>
			<summary aria-label={name}>{name}</summary>
			<div className="project-menu">{children}</div>
		</details>
	);
}
const themes = ["system", "light", "dark"] as const;
const themeIcons = { system: Monitor, light: Sun, dark: Moon };
const themeLabels = { system: "System", light: "Light", dark: "Dark" };
function ThemeControl() {
	const [theme, setTheme] = useState<(typeof themes)[number]>(() => {
		try {
			const saved = localStorage.getItem("studio.theme");
			if (saved === "light" || saved === "dark") return saved;
		} catch {
			/* Storage is optional. */
		}
		return "system";
	});
	useLayoutEffect(() => {
		const root = document.documentElement;
		const os = window.matchMedia?.("(prefers-color-scheme: dark)");
		function sync() {
			root.dataset.theme =
				theme === "system" ? (os?.matches ? "dark" : "light") : theme;
		}
		sync();
		if (theme === "system") os?.addEventListener("change", sync);
		return () => {
			os?.removeEventListener("change", sync);
			delete root.dataset.theme;
		};
	}, [theme]);
	const Icon = themeIcons[theme];
	return (
		<Select
			value={theme}
			modal={false}
			onValueChange={(next) => {
				if (next === null) return;
				setTheme(next);
				try {
					if (next === "system") localStorage.removeItem("studio.theme");
					else localStorage.setItem("studio.theme", next);
				} catch {
					/* The current tab can still switch themes. */
				}
			}}
		>
			<SelectTrigger
				className="theme-control"
				aria-label="Theme"
				aria-description={themeLabels[theme]}
				title={`Theme · ${themeLabels[theme]}`}
			>
				<Icon size={16} aria-hidden />
			</SelectTrigger>
			<SelectContent label="Theme">
				{themes.map((value) => {
					const OptionIcon = themeIcons[value];
					return (
						<SelectItem
							key={value}
							value={value}
							icon={<OptionIcon size={16} aria-hidden />}
						>
							{themeLabels[value]}
						</SelectItem>
					);
				})}
			</SelectContent>
		</Select>
	);
}
/** The header with its menus, around the project that is chosen in File. */
export function Shell({
	providers,
	children,
}: {
	providers: readonly StudioProvider[];
	children: ReactNode;
}) {
	const [guard] = useState(createLeaving);
	const [active, activate] = useState(providers[0]);
	const [refusal, refuse] = useProblem();
	useEffect(() => {
		if (!refusal) return;
		const timer = setTimeout(refuse, 8000);
		return () => clearTimeout(timer);
	}, [refusal, refuse]);
	function choose(provider: StudioProvider) {
		if (provider === active) return;
		const answer = guard.current?.() ?? true;
		refuse(
			answer === "busy"
				? "A change is still running. Switch projects once it has finished."
				: undefined,
		);
		if (answer === true) activate(provider);
	}
	const [file, setFile] = useState<HTMLDivElement | null>(null);
	const [edit, setEdit] = useState<HTMLDivElement | null>(null);
	return (
		<div className="studio flex h-dvh flex-col">
			<header className="studio-heading">
				<h1
					aria-label="Analytics Studio"
					className="flex items-center gap-2 text-base font-semibold tracking-tight"
				>
					<span className="rounded-lg bg-teal-700 p-1.5 text-white">
						<ChartNoAxesCombined size={18} aria-hidden />
					</span>
					<span className="brand-name">Analytics Studio</span>
				</h1>
				<strong className="project-name">{active?.label}</strong>
				<Menu name="File">
					<div ref={setFile} />
					<div className="example-list">
						<span className="example-label text-muted text-xs">Examples</span>
						{providers.map((provider) => (
							<button
								className="disclosure"
								type="button"
								key={provider.label}
								aria-current={provider === active ? "true" : undefined}
								onClick={() => choose(provider)}
							>
								{provider.label}
							</button>
						))}
					</div>
				</Menu>
				<Menu name="Edit">
					<div ref={setEdit} />
				</Menu>
				{active?.note && <span className="text-muted">{active.note}</span>}
				<ThemeControl />
			</header>
			<div aria-live="polite" className="switch-refusal">
				{refusal && <p key={refusal.attempt}>{refusal.text}</p>}
			</div>
			<main className="flex min-h-0 flex-1 flex-col">
				<ActiveProvider.Provider value={active}>
					<FileSlot.Provider value={file}>
						<EditSlot.Provider value={edit}>
							<LeaveGuard.Provider value={guard}>
								{children}
							</LeaveGuard.Provider>
						</EditSlot.Provider>
					</FileSlot.Provider>
				</ActiveProvider.Provider>
			</main>
		</div>
	);
}
