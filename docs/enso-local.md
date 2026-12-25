# Local Enso projects

How to run Studio against a local Enso engine, what the adapter supports and how its
session behaves. The wire format is described in [protocol.md](protocol.md).

## Try a local Enso project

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

The picker uses Enso's component groups. Suggested appears when the engine
ranks its suggestions, and All includes ungrouped operations. On a touch
screen, tap an operation that shares its name with another to inspect it,
then tap again to select it. Search also finds public methods and
constructors outside the current imports, up to 40 at a time. Use **Show
more results** for the rest. You can read about these but not add them yet.
If suggestions change during a search, reopen the picker.

You can type while the components of **Add source** load. Enter chooses one
once they are there.

Each time you open the picker, Studio reads Enso's latest suggestions for
the receiver and its parent types within the fixture's imports. Reopen
the picker to see methods added, changed or removed during the session.
Only the two table operations above accept edits, with integer arguments
or omitted defaults. Other methods are available for inspection.

## Edit trusted Enso code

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
sample's supported tables, numbers, text and File paths. The picker uses live methods and constructors in scope.
**+ Source** also offers static methods on public modules and types that the
sample's Standard.Base and Standard.Table imports re-export, such as
**Data.read** and **File.new**. A source that shares its short name with
another in scope is refused. Qualify it in Code. Sources on
re-exported types, such as **File.new**, need the wildcard import
`from Standard.Base import all`. Importing one name offers its sources only
when that name is the module that defines them, as with **Data**. Hiding any
name from a wildcard leaves out all of that library's sources.
A File card shows its path.

To load your own data, choose **Add source → Data.read → Choose CSV**. Studio
copies the file into the temporary project when the card is submitted.
**Replace CSV** keeps the previous copy for Undo. **Expression** still accepts
a typed path, which Enso reads in place. The picker accepts UTF-8 files with
unique headers, up to 5 MiB, 50 columns and 10,000 data rows. A project holds
up to 64 copies or 20 MiB, including undo history. The copies go only to the
local Studio server, and any code in the project can read them. Reopening
through **File** in the same tab restores them while that server runs. You
cannot get them back after the server restarts or the tab closes, so keep
your originals. The server can hold them in memory until it stops, even
after the tab closes. A chosen file needs the sample's wildcard
`Standard.Base` import. Code that works out a path from `enso_project`
keeps every copy in the project, because Studio cannot tell which it reads.
Those copies count towards the limits until that code is removed and the
project is reopened through **File**.

To start without the sample, choose **File → Blank Enso project**. It opens
with no cards and keeps its history and CSV copies separate from **Enso
tables**. Switching away and back in the same tab restores confirmed work
and starts a new undo history.

To join and filter two CSVs, load each one as above and name the cards
**orders** and **products**. Use the **+** on **orders** to add **join** and
choose **products** for **right**. On the join card choose **+ → on**, select
**Equals**, pick the key from each table and click **Apply**. Then add
**filter** from the join, choose a column and use **+ → filter** to pick a
condition such as **Greater**. Apply or cancel a condition before editing
another argument. Escape also cancels it. **Other choices and expression**
keeps the plain field available. Comparing with typed text, a date or a
true or false value still needs an expression, for example
`..Equal "Coffee"`. So do several join keys and combined conditions.
On cards that were already open, use **Load choices** first.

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
retry, because a restarted server opens the sample, or an empty blank
project, instead. Reloading the page does the same and loses the temporary
edits.
Run the editing scenario with
`pnpm exec playwright test e2e/enso.spec.ts -g "live editing"` with all
three variables set. Unset `STUDIO_ENSO_EDIT` for the preview suite.

The interactions that every project shares also run against the engine:

```sh
pnpm exec playwright test e2e/session.spec.ts -g "Enso"
```

Set all three variables here too. Each interaction starts its own engine, one at
a time, and the 16 take about four minutes. Without the variables the same command
uses a test double and needs no engine.

Studio sends same-origin JSON POST requests to `/api/studio/open`,
`/read`, `/source`, `/status`, `/discover`, `/commit`, `/undo`, `/redo` and `/close` under the same prefix. A per-tab token identifies the
owner. Another owner receives HTTP 409 until teardown finishes. The
exception is `/source`, which returns the saved Code to any request that
sends the project's private key. It never starts or closes a session. Idle
sessions expire after 15 minutes. A status check every five seconds does
not extend this timeout. After connection loss, previews are marked stale on
the cards and in the Inspector, and edits are disabled. Copy any open draft before switching away and back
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
