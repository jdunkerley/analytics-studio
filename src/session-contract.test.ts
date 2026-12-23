import { readOnlySession } from "@analytics-studio/sdk";
import { exampleClient } from "@analytics-studio/sdk/example";
import { readingContract } from "@analytics-studio/sdk/session-contract";

// App adapters such as Enso import the suite from here and open asynchronously.
readingContract("Opened by a client", async () =>
	readOnlySession("client", await exampleClient.readWorkflow()),
);
