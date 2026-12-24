# Analytics Studio

The theme control in the header follows the operating system by default.
Choose Light or Dark to override it in this browser, or System to follow
OS changes again. Trace a parameter by selecting its connected name.
Wires end at the named argument or at the receiver dot for a method.
Outgoing wires start separately at the bottom of the card so the result
stays clear when you fold the expression or hide the result. Code uses
the same colors as the cards for names, references, functions, arguments
and literals.

Select an editable card and press **Delete** or use its trash icon. Downstream
cards stay in place with missing required inputs. Reconnect them from a
compatible output. Optional connections reset to their default (an empty
input in Structured graph, or 200 for the Bike threshold). Choose **Edit**
then **Undo** to restore the card and all its connections in one action.
Deleting a filter differs from bypassing it, which keeps the stream connected.

Choose **Structured graph** under **File** to edit a graph without
Code or execution. Add two tables with **+ Source**, add a Filter and Join
with the **+** on an output, then drag the second table output to the unbound right
input and confirm the connection. You can also activate the output with the keyboard and choose the
input. Use the card’s **+** to reveal **minimum** on Filter or **right**
on Join. Choose a table for Join. For Filter, enter a number or choose
**From** followed by the source name. Choose **Enter a value** to replace
a connection with a number. Remove the argument to leave the input unbound.
A Number starts at zero. Edit its value on the card and press Enter or
leave the field to commit. Escape restores the previous value.
Select a port to swap or insert. Choosing Filter or Join inserts it
immediately. Use **+** on the new card to add optional inputs.
The card menu offers delete and, for filters, move and bypass. Moving a filter reconnects
all its old consumers to the upstream table before inserting it on one wire.

Edits, undo and redo save automatically in this browser, separately from Bike.
Use the **File** menu to export or open native JSON. Opening a file requires
confirmation. Reloading restores the current graph and clears undo history.
If the saved graph is unreadable or storage is temporarily unavailable,
export any new work. Once storage is available, open a valid project and
confirm replacement to resume automatic saving.

The graph keeps each main stream anchored at the top. Secondary sources
and their transformations sit just above their first use. Shared sources
stay above every consumer, and independent sources start on the top row.
Extending a stream or fork can push a competing branch to the right.
Previewing a join can bring a source up to the top row and shift later
independent sources right. Follow the wires to see which inputs feed each
card. Tab follows declaration order.

An early frontend for exploring analytics workflows. The app opens a
read-only example of 855 bike trips across four fictional stations. Try
folding an expression, hiding its result and opening Code or Logs below
the workflow. No credentials or services are required.

Select **Filtered bike trips**. Click the italic name to rename a step
or its expression to edit it in place. Press Enter or leave the field to
finish, or Escape to cancel. A rename updates its bound references.
Click a step icon and choose **Show in Code** to select its expression.
Moving the Code cursor into an expression selects its card.

Open **+ Source**, a bottom **+** or a wire **+** to browse compatible
components. Search by name or alias (try `where` or `total`), or choose a
category. Scroll the category strip horizontally or use its side arrows.
Use the arrow keys to browse. Select **?** beside the current
operation for a short description. Escape closes help first. Stars save favourites in this browser. All puts compatible
favourites first. Search looks across categories and accepts spaces for
underscores.
Back keeps the search and category. Use the arrow keys and Enter to select a
component, or Escape to return without changing the workflow.

Change `minimum = 200` to `minimum = 160` to see three rows and a total
of 757 instead of 596. Valid Code changes update the project automatically.
Incomplete Code keeps the last valid results visible. Correct it or press
Escape to restore the last valid source. **Undo** and **Redo** move between
valid versions. Local typing history resets when another edit replaces Code.

The filter accepts a non-negative safe integer or a reference. Add a
second number such as `higher = 300` before the filter in Code.
Use **at_least** on the Filter card to select a number or choose **Enter a value**
and type a threshold. Each change has
its own Undo. Activate an input dot with Enter or a click to focus its
producer. A member call’s receiver dot follows the first line of the expression.
Folding moves it to the heading. Editing shows the complete call.

The table and numbers can appear in any order before the filter. Numeric
IDs follow declaration order. Inserting a number before an existing one
or removing the first can move a name to a different ID. Review the
confirmation before applying that change. A literal needs no number card.
Narrow windows scroll horizontally to preserve
stream columns. In Code, update references when renaming. Other step IDs follow
operations across renames. Reusing another step's old name requires
confirmation. Comments and formatting outside edited ranges
are preserved.

The editable example loads DuckDB-Wasm on demand in a dedicated worker
(about 36 MB of Wasm before compression, requires Wasm exception handling).
The adapter retains the station table and recalculates only the threshold
and its downstream filter and sum. A formatting-only edit can reuse the
last calculation. Only a bound number reaches the prepared query.
The source text stays in the browser. Logs retain the latest evaluation
or diagnostic, when Escape restores an earlier preview.
If a card update fails, the form keeps your input and displays the error.
Correct the value and retry, or cancel to leave the applied document unchanged.

While a draft is incomplete or pending, the last valid results are marked stale.

Each table shows up to 100 rows. Choose **Profile** to see missing and
distinct counts for all rows, plus minimum, maximum and mean for numeric
columns. Missing cells are excluded from distinct counts and numeric
statistics. Zero counts as a value. A dash means the statistic is
unavailable. Switching views leaves the workflow and results unchanged.

## Build from an empty canvas

From the **File** menu beside the title choose **New Project** and
**Start empty**. Choose **Add source**, search for **Bike trips** and
choose **Add**. Use **+ Source** in the next canvas column or a table's
**+** for compatible steps.

1. Choose **Number**. The `minimum` card starts at 200. Edit its whole-number
   value directly on the card and press Enter or leave the field.
2. Search for **Filter** from stations. Keep Trips and select minimum
   for `at_least`, or choose **Enter a value** and type 200.
3. Choose **Sum** from busy. The result is 596. Toggle **Profile** on
   busy to see a mean of 298.

Every applied step has its own Undo. You can save and reopen intermediate
workflows. The bike adapter offers one table, up to two numbers before
the filter, one filter and up to two sums. Only operations compatible
with the current steps appear in search.

## Branch a table

Drag a bottom **+** to a highlighted argument, literal or method receiver.
Review the old and new values and choose **Connect**. Drag a used dot to
swap two compatible inputs. The preview shows both changes. A swap must
keep both inputs valid and each source must precede its consumer in Code.
One Undo restores both. Escape cancels a drag or preview without editing.
Drop on blank canvas to browse with the source selected.

For the same actions by keyboard or click, activate the bottom **+** and
choose **Connect … to an input**, or activate a used dot to move it.
The list explains unavailable targets. Bike trips supports earlier number
declarations for thresholds and earlier tables for sums. The filter
receiver is restricted to the original table.

Each wire starts at a separate dot below its producer. Choose the **+**
beside the dots to add another consumer in the next available column.
The first **+** on an unused table continues its column. When a filter
can be inserted, the **+** on the wire changes just that connection.
The buttons appear only when compatible operations are available.
**+ Source** stays in the first row beside the independent inputs.

In the editable example choose **+ Source**, then **Sum · from stations**.
The new branch totals 855 alongside the filtered total of 596. Choose
**Remove** from the busy icon menu and confirm stations as the replacement for every
consumer. Both sums now show 855. Choose **Insert filter** from either sum’s icon menu
or the wire’s **+**. Selecting the component immediately filters only that input
with a threshold of 200. Edit the threshold on the new card.
Select an existing number in **at_least** to connect it. Cancel leaves history unchanged.
The source cannot be removed without a compatible replacement.

In Code, put the caret inside a table expression and press **Ctrl+Space**
to see compatible operations. Enter appends the chosen declaration using
the same catalogue as the graph.
Sum IDs follow declaration order. A single filter is supported, and all
numbers must precede it. Insertion is available on a direct sum when
there is no filter and no number follows that sum.

## Local projects and export

The browser keeps one current workflow in local storage on this origin.
It includes code, literals, comments and bindings. It excludes external
rows, results and undo history. Return to **Filtered bike trips** after
reload to resume. Reconnect external data when prompted. **Download stored workflow**
exports the local file unchanged before you reconnect or replace it. If storage fails
or another tab changes the stored project, export a copy before leaving.

Use **Export project** in the **File** menu for a portable JSON download.
Export before replacing the current workflow with **New Project** or
**Open Project**. Cancelling or opening a malformed file leaves it intact.

Bike trips files store source, IDs, names and bindings. Workflows with
a table, a number, a filter and a sum still use version 1. Partial
workflows and literal filters without a number declaration use version 2.
A direct sum of stations or a second sum requires version 3. Open these
files in a build supporting the corresponding operations.
Code literals and comments are visible in both modes. Keep sensitive text
out of the source. Workflow-only files omit input rows. The built-in
sample resolves by ID. **Include data** embeds all input rows in plain
text. Neither mode exports results, paths from file pickers, logs or undo
history. Opening validates the document and recalculates in a fresh session.

For a project using `input("Stations")`, reconnect omitted rows with a
UTF-8 JSON file such as `[["First", 12], ["Second", null]]`. This initial
adapter accepts up to 5,000 pairs of station text and a finite trip count
within the safe integer range or null. Files are limited to 2 MB each.
These limits apply to legacy JSON inputs and project versions 1–3.

## Import a table

In **New Project** or when reconnecting Stations in **Open Project**, choose
**Import CSV** and select a local UTF-8 comma-separated file. The first row
contains the headers. Double-quote cells containing commas or line breaks
and double any quotes inside them. Review the preview and choose **Use table**.
The browser reads the file only when selected. Cancel keeps the current workflow.
The same limits, types and operations apply to CSV and paste.

**Include data** embeds the original CSV text in a version 5 download.
Workflow-only exports and local recovery require explicit reconnection.
Neither mode needs a file path. Earlier project versions still open.

Choose **New Project** and select **Paste table**. Paste tab-separated
cells with unique column names in the first row. Use double quotes around
tabs and line breaks, and double a quote inside a quoted cell. The limits
are 10,000 data rows, 50 columns and 5 MiB of UTF-8 text. Blank cells
count as missing. A column needs at least one value and all its nonblank
values must be finite decimal numbers to infer Number. Otherwise it stays
Text. Review the types and first five rows before choosing **Use table**.
Numbers use double precision. Trips values above 9,007,199,254,740,991
in magnitude or too small to distinguish from zero produce a row error.
Other columns with out-of-range numbers stay as text.

The bike adapter profiles every column. A numeric `Trips` column enables
Filter and Sum and starts with a total across all rows. Insert a filter
before the total to narrow the result. Values never become workflow code.

**Include data** stores the original pasted text in version 4, allowing
extra space for JSON escaping. Otherwise the existing workflow format
is preserved. In **Open Project**, paste a replacement table to reconnect
Stations. The current workflow stays in place until the new one opens.

## Run locally

Use Node 24.15 or later in the 24.x line. The version in
[.node-version](.node-version) matches CI. From the repository root, run

```sh
npm install --global pnpm@12.29.0
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite.

### Try a local Enso project

The optional adapter needs a trusted Enso engine and a compiled Enso IDE
checkout. It was tested with engine 2026.1.1-dev and the embedded Ydoc
protocol. Set `ENSO_BIN` to the engine executable and `ENSO_IDE_ROOT` to
the checkout containing the built `app/ydoc-shared`, `app/ydoc-channel`
and `app/ydoc-server` packages and installed GUI dependencies. Then run
`pnpm dev --host 127.0.0.1` and use the printed IPv4 loopback URL.

Choose **File → Enso tables**. Studio creates a disposable local project,
opens its main module and shows the evaluated table and its row count in
the same canvas as Bike trips. Select a card and open **Inspector** to
inspect the result. Click **+** on an output to browse methods for its type.
Search for **take** on the trips table and select it to inspect its arguments
and defaults. Switching away closes the session and removes the
temporary project. This example supports one
tab at a time and does not open arbitrary files.

On the edge of **trips**, choose **+**, search for **take** and enter
`2` as the range. Leave the range blank to use Enso's default. Add
**row_count** to the resulting table to see its size. Use **Edit → Undo**
and **Edit → Redo** to replay these edits. Enso saves to the disposable
project only. Switching away clears undo history. Returning through File
in the same page opens a new session with the last edits the server saved.
The local server keeps up to eight recently edited examples in memory.
Reloading the page, restarting Studio or eviction starts a fresh example.

The picker uses Enso’s component groups and shows Suggested when the
engine supplies ranked suggestions. All includes ungrouped operations.
Tap a different same-name overload to inspect it, then tap again to select.
Each time you open the picker, Studio reads Enso's latest suggestions for
the receiver and its parent types within the fixture's imports. Reopen
the picker to see methods added, changed or removed during the session.
Only the two table operations above accept edits, with integer arguments
or omitted defaults. Other methods are available for inspection.

#### Edit trusted Enso code

For local development only, set `STUDIO_ENSO_EDIT=1` alongside the two
Enso variables before starting `pnpm dev --host 127.0.0.1`. This lets the
server execute code with your account's file and network permissions.
Only run code you trust. Studio asks for confirmation before the first
edit in a session and before reopening a project that may contain saved
user code. If an edit fails, Studio restores the previous module and may
run it again, repeating its external effects. Undo cannot reverse external
effects. Preview builds keep the restricted operation set even with the
switch set.

Setting the switch authorises every eligible local client to run Enso
code until you stop the server. Studio's prompts help you avoid running
code by accident. They are not a security control, and the server does not
check that you accepted them. Another program on this machine that sends
valid same-origin loopback requests can open a session and run code
that reads or changes your files and uses the network. Leave the switch
unset on shared machines, and restart without it when you finish editing.

Click **trips** in the card header to rename it to **rides**. Follow
the receiver wire from **row_count** back to the renamed table. Use
**+ Source** to search for **Table.new** and enter
`[["Value", [10, 20, 30]]]` for columns. Click a card expression to
edit it, for example to change `rides.take 2` to `rides.take 3`.
Press Enter to submit or Escape to cancel. In **Code**, choose **Enable live editing** if prompted. Once trusted,
changes run automatically after a 400 ms pause.
Keep typing while an update runs. Escape restores the last confirmed
module for an unsent or rejected change. It cannot cancel running code. If the encoded edit exceeds 64 KiB, shorten the
draft and try again. Both views share **Edit → Undo** and **Redo**.

Keep imports followed by a single argumentless `main` block with named
assignments and a final result. Cards support direct receivers, aliases and direct argument connections.
Studio rejects dependencies it cannot represent. Keep results to the
sample's supported tables and integers. The picker uses live methods and constructors in scope.
Choose **zip** from the output **+** on **trips**. Its card appears
with the receiver connected and **right** empty. Add **drop** from **trips**,
then drag the output **+** on **drop** onto **right** or choose it from
the input list. The card runs when its required inputs are complete.
Incomplete cards stay local until then. Undo or Delete removes one.

To swap existing wires, drag the dot for **trips** → **zip.self** onto
**zip.right** and choose **Swap inputs**. You can also focus the dot and
press Enter to choose the other input. To replace just one connection,
use the producer’s **+** and choose **Connect**. A replacement must come
from a compatible earlier step. Undo restores both sides of a swap together.

Use the **+** on the card to reveal an optional argument such as
**right_prefix**. Edit it in place and press Enter or leave the field.
Removing the argument restores its default. Multiline expressions stay in
Code. Password binding is unavailable without a secure credential provider.
Date and time fields use local values. Explicit zones and higher precision
stay in expressions. Use the sample's unaliased imports for **+ Source**. Changing to an alias
requires writing the constructor in Code. Reopening runs the last saved
module again, including any external effects. Studio never automatically
recomputes a slow saved module at startup. If that module no longer runs,
Studio shows the last Code the server saved so you can copy it. This never
runs it and includes an edit whose reply was lost. If the server cannot be
reached, Studio shows the last Code this page received. Copy it before you
retry, because a restarted server opens the sample instead. Reload the page
to reset to the sample and lose the temporary edits.
Run the editing scenario with
`pnpm exec playwright test e2e/enso.spec.ts -g "live editing"` with all
three variables set. Unset `STUDIO_ENSO_EDIT` for the preview suite.

Studio sends same-origin JSON POST requests to `/api/studio/open`,
`/read`, `/source`, `/status`, `/discover`, `/commit`, `/undo`, `/redo` and `/close` under the same prefix. A per-tab token identifies the
owner. Another owner receives HTTP 409 until teardown finishes. The
exception is `/source`, which returns the saved Code to any request that
sends the project's private key. It never starts or closes a session. Idle
sessions expire after 15 minutes. A status check every five seconds does
not extend this timeout. After connection loss, previews are stale and
edits are disabled. Copy any open draft before switching away and back
through File. Reopening restores the last source the server saved. If the
connection to Enso closes while it saves an edit that ran successfully,
the server keeps that edit.

Use Vite’s q command to stop Studio.
The development and preview close hooks await cleanup. Ctrl+C and abrupt
termination can bypass those hooks. Failed cleanup is retried before another
project opens. Studio allows six seconds for normal engine shutdown and
six more for forced termination. Project creation has a 30-second deadline
and skips the grace period on cancellation. If termination fails, Studio
keeps the directory. While Studio is running, a failed project close
(including idle expiry) schedules one automatic retry after ten seconds.
A new open or shutdown also retries pending cleanup. A replacement project
cannot start until cleanup succeeds. After switching away or leaving the
page, check the server console for failures. The closed view cannot show
a cleanup notification.
A persistent failure can interrupt a Vite restart. Check the
server console for the temporary directory and remove it only after its
engine has exited.

The example only accepts complete primitive tables so that partial rows cannot distort profiles. The shared
Inspector now works even when a project has no undo history.

Run `pnpm test:server` and `pnpm exec playwright test e2e/enso.spec.ts`
with both variables set to exercise the real engine. Without them the
normal build omits the menu entry and the engine tests report skips.
Only enable this on a trusted local machine. The adapter requires a
same-origin client on loopback, but the engine's own local ports are
accessible to other processes on this machine.

### Searching beyond imports

In the Enso component browser, type a name, alias or qualified path to include public methods and constructors outside the current imports. Use **Show more results** for subsequent pages of up to 40 suggestions. These additional entries are available for inspection. Adding the import automatically is still pending. If suggestions change during a search, reopen the picker to refresh them.

## Project structure

| Location                     | Responsibility                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [sdk](sdk/src/index.ts)      | Framework-independent TypeScript contracts for reading a workflow snapshot. The [example client](sdk/src/example.ts) supplies the sample. |
| [src/main.tsx](src/main.tsx) | Connects the client, TanStack Query cache and router to React.                                                                            |
| [routes](src/routes)         | TanStack file routes. The pathless shell wraps the index route, which loads the snapshot.                                                 |
| [features](src/features)     | The shell and workflow screens, query options and interaction tests.                                                                      |
| [components](src/components) | Shared views that receive data through props.                                                                                             |
| [ui](src/ui)                 | Base UI controls and Lucide icons. [Tailwind and CSS](src/styles.css) provide the styling.                                                |
| [e2e](e2e)                   | Playwright tests against the production bundle.                                                                                           |

The app and SDK share workspace tooling and disable registry publishing.
The SDK exports TypeScript source for the app build. To try a different
data provider, implement `WorkflowClient` and inject it in `src/main.tsx`
with a fresh query cache.
The optional `openSession` method provides a revisioned editing session.
The [bike adapter](src/bike-session.ts) owns the source grammar and SQL.
The SDK ignores late replies after a newer edit, discard or close.

Add a screen under `src/features` and wire it into `src/routes`. Running Vite or
building regenerates `src/routeTree.gen.ts`. Commit that file with
route changes so a clean checkout can type-check immediately.

## Verify changes

Start [Council review](.agents/skills/council/SKILL.md) and open the pull request while review runs.
It includes a review brief you can use with or without a skill runner.

```sh
pnpm verify
pnpm exec playwright install --only-shell chromium
pnpm e2e
```

`pnpm verify` runs Biome, TypeScript, Vitest and the production build.
`pnpm e2e` builds from the current source, starts a temporary preview on
port 4173 and closes it after the test. After editing, use `pnpm format` to apply Biome's
formatting and safe fixes.

## Continuous integration

Every pull request and push to `main` runs three independent checks.

- **Biome** runs `pnpm lint` across the app and SDK. Lint warnings, errors,
  formatting differences and import ordering issues fail the check.
- **Build and test** checks types, runs the unit tests, builds and exercises
  the production app in Chromium, and checks the generated route tree.
- **TruffleHog** checks incoming commit diffs and separately scans the
  resulting files to cover merge resolutions. Findings and scan errors
  fail the job. The scanner does not contact service providers to
  validate candidate secrets.

If a real credential is committed, revoke or rotate it immediately. Remove
it from the affected commits before resubmitting the change.

## Licence

[MIT](LICENSE)
