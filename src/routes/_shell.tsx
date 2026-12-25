import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Shell } from "@/features/shell/shell";

export const Route = createFileRoute("/_shell")({
	component: () => (
		<Shell providers={Route.useRouteContext().providers}>
			<Outlet />
		</Shell>
	),
});
