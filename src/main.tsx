import { exampleClient } from "@analytics-studio/sdk/example";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createStudioRouter } from "@/router";
import "@/styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
const queryClient = new QueryClient();
const router = createStudioRouter({
	queryClient,
	client: {
		...exampleClient,
		openSession: async () => (await import("./bike-session")).openBikeSession(),
	},
});

createRoot(root).render(
	<StrictMode>
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>
	</StrictMode>,
);
