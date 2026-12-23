import {
	createContext,
	type ReactNode,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { type Provider, providers } from "@/projects";
import { ChartNoAxesCombined, Monitor, Moon, Sun } from "@/ui/icons";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/ui/select";

export const ActiveProvider = createContext<Provider | undefined>(undefined);
export const LeaveGuard = createContext<{
	current: (() => boolean) | null;
} | null>(null);
export const ProjectSlot = createContext<HTMLDivElement | null>(null);
export const StatusSlot = createContext<HTMLDivElement | null>(null);
export const StructuredExample = createContext(false);
export const EditableExample = createContext(false);

export const FileSlot = createContext<HTMLDivElement | null>(null);
export const EditSlot = createContext<HTMLDivElement | null>(null);
const examples: Record<string, string> = {
	original: "Bike trips",
	filter: "Filtered bike trips",
	structured: "Structured graph",
	...Object.fromEntries(
		Object.entries(providers).map(([key, p]) => [key, p.label]),
	),
};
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
export function Shell({ children }: { children: ReactNode }) {
	const guard = useRef<(() => boolean) | null>(null);
	const [menu, setMenu] = useState<HTMLDivElement | null>(null);
	const [slot, setSlot] = useState<HTMLDivElement | null>(null);
	const [example, setExample] = useState<keyof typeof examples>("original");
	const [file, setFile] = useState<HTMLDivElement | null>(null);
	const [edit, setEdit] = useState<HTMLDivElement | null>(null);
	const editable = example === "filter";
	const provider = providers[example];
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
				<strong className="project-name">{examples[example]}</strong>
				<Menu name="File">
					<div ref={setFile} />
					<div className="example-list">
						<span className="example-label text-muted text-xs">Examples</span>
						{(Object.keys(examples) as (keyof typeof examples)[]).map((key) => (
							<button
								className="disclosure"
								type="button"
								key={key}
								aria-current={example === key ? "true" : undefined}
								onClick={() => {
									if (key !== example && guard.current?.() !== false)
										setExample(key);
								}}
							>
								{examples[key]}
							</button>
						))}
					</div>
				</Menu>
				<Menu name="Edit">
					<div ref={setEdit} />
					{example === "original" && (
						<span className="text-muted text-sm">Read-only workflow</span>
					)}
				</Menu>
				<div hidden={!editable} ref={setMenu} />
				<div
					ref={setSlot}
					className="flex items-center gap-2 text-muted text-sm"
					role="status"
				/>
				{example === "original" && (
					<span className="text-muted">Read-only</span>
				)}
				{provider && <span className="text-muted">Temporary project</span>}
				<ThemeControl />
			</header>
			<main className="flex min-h-0 flex-1 flex-col">
				<FileSlot.Provider value={file}>
					<EditSlot.Provider value={edit}>
						<EditableExample.Provider value={editable}>
							<ProjectSlot.Provider value={menu}>
								<StatusSlot.Provider value={editable ? slot : null}>
									<StructuredExample.Provider value={example === "structured"}>
										<ActiveProvider.Provider value={provider}>
											<LeaveGuard.Provider value={guard}>
												{children}
											</LeaveGuard.Provider>
										</ActiveProvider.Provider>
									</StructuredExample.Provider>
								</StatusSlot.Provider>
							</ProjectSlot.Provider>
						</EditableExample.Provider>
					</EditSlot.Provider>
				</FileSlot.Provider>
			</main>
		</div>
	);
}
