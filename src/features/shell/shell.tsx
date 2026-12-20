import {
	createContext,
	type ReactNode,
	useLayoutEffect,
	useState,
} from "react";

import { ChartNoAxesCombined, Monitor, Moon, Sun } from "@/ui/icons";
export const ProjectSlot = createContext<HTMLDivElement | null>(null);
export const StatusSlot = createContext<HTMLDivElement | null>(null);
export const StructuredExample = createContext(false);
export const EditableExample = createContext(false);

function ThemeControl() {
	const [theme, setTheme] = useState(() => {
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
	const Icon = theme === "system" ? Monitor : theme === "light" ? Sun : Moon;
	return (
		<label className="theme-control" title={"Theme · " + theme}>
			<Icon size={16} aria-hidden />
			<select
				aria-label="Theme"
				value={theme}
				onChange={(e) => {
					const next = e.target.value;
					setTheme(next);
					try {
						if (next === "system") localStorage.removeItem("studio.theme");
						else localStorage.setItem("studio.theme", next);
					} catch {
						/* The current tab can still switch themes. */
					}
				}}
			>
				<option value="system">System</option>
				<option value="light">Light</option>
				<option value="dark">Dark</option>
			</select>
		</label>
	);
}
export function Shell({ children }: { children: ReactNode }) {
	const [menu, setMenu] = useState<HTMLDivElement | null>(null);
	const [slot, setSlot] = useState<HTMLDivElement | null>(null);
	const [example, setExample] = useState("original");
	const editable = example === "filter";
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
				<div hidden={example === "original"} ref={setMenu} />
				<select
					aria-label="Example"
					className="cursor-pointer"
					value={example}
					onChange={(event) => setExample(event.target.value)}
				>
					<option value="original">Bike trips</option>
					<option value="filter">Filtered bike trips</option>
					<option value="structured">Structured graph</option>
				</select>
				<div
					ref={setSlot}
					className="flex items-center gap-2 text-muted text-sm"
					role="status"
				/>
				{example === "original" && (
					<span className="text-muted">Read-only</span>
				)}
				<ThemeControl />
			</header>
			<main className="flex min-h-0 flex-1 flex-col">
				<EditableExample.Provider value={editable}>
					<ProjectSlot.Provider value={menu}>
						<StatusSlot.Provider value={editable ? slot : null}>
							<StructuredExample.Provider value={example === "structured"}>
								{children}
							</StructuredExample.Provider>
						</StatusSlot.Provider>
					</ProjectSlot.Provider>
				</EditableExample.Provider>
			</main>
		</div>
	);
}
