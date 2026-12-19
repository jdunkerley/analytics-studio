import { createContext, type ReactNode, useState } from "react";
import { ChartNoAxesCombined } from "@/ui/icons";

export const EditableExample = createContext(false);

export function Shell({ children }: { children: ReactNode }) {
	const [editable, setEditable] = useState(false);
	return (
		<div className="flex h-dvh flex-col">
			<header className="flex items-center gap-3 border-b border-line px-5 py-3">
				<span className="rounded-lg bg-brand p-1.5 text-white">
					<ChartNoAxesCombined size={18} aria-hidden />
				</span>
				<h1 className="text-sm font-semibold tracking-tight">
					Analytics Studio
				</h1>
				<select
					aria-label="Example"
					className="ml-auto rounded-md border border-line bg-white px-3 py-1.5 text-sm text-muted"
					value={editable ? "filter" : "original"}
					onChange={(event) => setEditable(event.target.value === "filter")}
				>
					<option value="original">Bike trips · Read-only example</option>
					<option value="filter">Filtered bike trips · Editable</option>
				</select>
			</header>
			<main className="flex min-h-0 flex-1 flex-col">
				<EditableExample.Provider value={editable}>
					{children}
				</EditableExample.Provider>
			</main>
		</div>
	);
}
