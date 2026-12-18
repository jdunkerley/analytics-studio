import type { ReactNode } from "react";
import { ChartNoAxesCombined } from "@/ui/icons";

export function Shell({ children }: { children: ReactNode }) {
	return (
		<div className="flex h-dvh flex-col">
			<header className="flex items-center gap-3 border-b border-line px-5 py-3">
				<span className="rounded-lg bg-brand p-1.5 text-white">
					<ChartNoAxesCombined size={18} aria-hidden />
				</span>
				<h1 className="text-sm font-semibold tracking-tight">
					Analytics Studio
				</h1>
				<span className="ml-auto text-xs text-muted">Read-only example</span>
			</header>
			<main className="flex min-h-0 flex-1 flex-col">{children}</main>
		</div>
	);
}
