# Sessions

`SessionCore` is the interface every backend implements to reach the shared
canvas. Read one state with `read()`, follow it with `subscribe()` and send
every change through `preview`, `commit`, `undo` and `redo`. All of them
return promises, including on local backends. Expected outcomes resolve as
results. Only `discover` and `controls` can reject, when the backend does not
answer. Check `connection` afterwards. If it is still `open`, the query can be
sent again.

`commit`, `undo`, `redo` and `source.submit` answer `rejected` or `conflict` only
if nothing was saved. `unknown` means that the reply was lost, or that the session
closed first, and the backend may have saved the change. Open the project again to
find out. `commit` refuses whatever `preview` refuses, so the preview is optional.
`editProblem(result)` gives the text to show for a result that was not confirmed.

The state holds the last confirmed graph with its document, results, history
and capabilities. Drafts, writes in progress and lost connections appear
beside it. Use `canEdit(state)` to decide whether an edit can be submitted.
Read `state.capabilities` to decide which controls to show. An absent
capability is unsupported, and one with an `unavailable` reason cannot be
used at the moment. Never test which backend supplied a session.

A session with `consent` runs code that the user wrote. `state.authorized`
says whether they have agreed, and `consent.authorize()` asks them.

A backend that can look up choices for an argument supplies `controls` and
`argumentForm`. Ask on a user action, or unprompted unless `authorized` is false.
Ask again whenever `state.controlVersion` changes.

`createStudioSession(core)` adds what every backend shares. `calls` starts and
edits cards that are not complete enough to run. It refreshes them when the graph
moves on and submits them once nothing is missing. `state.calls` lists them beside
the confirmed cards. `undo` and `redo` then take incomplete calls and confirmed
edits in the order they were made. Pass a file as the value of an argument that takes
one. While a queued run would interrupt the user, call `calls.hold()`, and call the
function it returns afterwards.

- `structuredSession(graph)` presents a `StructuredGraph`. It
  follows edits made directly on the graph too. An edit publishes before
  `commit` returns, so it never appears as pending. An edit that a subscriber
  commits during a notification applies at once. It is announced after the
  earlier revision and before its promise resolves. The session listens to its
  graph until you close it.
- `sourceSession(engine)` presents a `WorkflowSession` whose adapter supplies
  `graph`, `planGraphEdit`, `components` and `capabilities`. `graph` must
  succeed for every document that `evaluate` accepts. While an edit is being
  evaluated the session keeps showing the last confirmed document with
  `pending` set. A failed evaluation returns `restored`, the revision at which
  the same document can be edited again. `source` holds Code as a draft:
  `change` never runs it, `submit` evaluates and commits it, and a `confirm`
  result lists names that move between steps. Submit again with that list as
  `confirmRenames` to accept them. If the draft has another list by then, it asks again.
  Code evaluated directly on the engine
  appears as a draft that you can submit or discard. `complete` offers text to add to
  the end of Code, from the adapter's hook of the same name.
- `readOnlySession(graphId, snapshot)` presents a copy of an evaluated snapshot. List
  steps in dependency order and pass a fresh graph ID for each session. It
  throws if a wire refers to a missing or later step.

The canvas, Code and the Inspector read everything from a session. For Code, follow
`state.draft` and not the result of `submit`. A draft can be submitted when its status is
`editing`, after `submitDelay` milliseconds without typing. A `conflict` cannot be submitted.
`discard` clears it if the backend has the newer document. Otherwise it stays, with the text
of the confirmed document and a `diagnostic` that says what to do. Leave text whose evaluation
was refused as `invalid`, because an editor submits every new `editing` draft. A submission can
also be `rejected` because nothing was sent, as after a lost connection. Then the draft may stay
`editing`.

A project that can be saved supplies `files`. `serialize()` gives the confirmed project as text
and `prepare(text)` checks a file before anything is replaced. `storageKey` says where the browser
keeps it. Every session that `files` opens belongs to the caller, who closes it. A project
without `files` shows no file controls.

Call `session.discard()` when the user agrees to leave unfinished work behind. It drops the Code
draft and every call that is not confirmed, also those that `redo` could bring back. Confirmed
edits and their history stay, so a project can remain open behind another one. An edit that is
already running goes on, and a call that is refused comes back with the reason.
`createStudioSession` closes a backend that it cannot present, and then throws.

To check an adapter, call `readingContract` and `editingContract` from `@analytics-studio/sdk/session-contract` in its Vitest
tests. The functions that open a session may be asynchronous. A fixture must
open with empty history, and the suite closes its session. Set
`failedEvaluation` to `rejects` if a failed evaluation leaves the document as
it was. Set it to `commits` if the edit is kept, with a `diagnostics` entry and
no result for each failed step. The suite can only check that choice when the
fixture supplies `hold`. Supply `batch`
only if the backend accepts several commands in one edit, `hold` if its
writes wait, `lose` if the reply to a write can be lost, `code` if it has editable Code, `abandonsCode` if newer text or a discard
abandons Code that is already running, and
`released` if it holds something to release. Rules without
their hook are reported as skipped. This entry point
imports Vitest. `@analytics-studio/sdk/lenient-backend` is a small in-memory backend that commits
failed evaluations. Lint rejects both in the app outside tests.

# Graph snapshots

Use `WorkflowSession.readGraph()` for an applied document when an adapter supplies
a graph projection. It returns undefined for unsupported adapters, drafts,
pending edits and closed sessions. Reading a graph never runs the workflow.
Treat the graph ID and revision as a pair. Opening a new Bike session creates
a fresh scope, even for the same file.

A structured adapter can supply a `GraphSnapshot` directly without source,
execution or result data. List nodes in dependency order and keep independent
ties stable. Use persistent IDs for nodes and local IDs for each port direction.
Preserve IDs across rename and re-evaluation. Names and expression text are
display data. Bike uses its existing declaration roles and a single output
called `result`. Its only input literal is a numeric filter threshold.

A primary input continues a stream. Secondary inputs join other streams and
parameters configure an operation. An input retains its role when its binding
changes. Call `graphEdges(snapshot)` to check structural invariants and derive
connections. Type compatibility and expression validity belong to the adapter.
This check assumes typed SDK data. Validate untrusted files separately.

## Identity and capabilities

Bike IDs identify declaration slots. They survive renames and evaluation
of the same declarations. Structural edits in Code may reassign a slot.
For example, removing the first sum changes the surviving sum from
`secondTotal` to `total`. Reconcile selections after structural edits and
never apply a stored target against a different revision.

The source flag indicates a Code representation, execution indicates
runtime support and history indicates undo and redo support. These flags
describe features, not whether an action is currently available. Read the
session's canUndo and canRedo properties for current history availability.
Repeated reads of the same applied revision return the same frozen snapshot.
The session copies only declared graph fields before caching them. Keep
adapter-specific metadata outside this boundary.

## Graph edits

Send a graph ID, base revision and ordered commands to a GraphEditor. An empty
batch or identical candidate leaves the revision and history unchanged.
Preview returns a description and affected node IDs. Commit plans again and
only publishes a validated candidate. Refresh on conflict, including when a
draft, newer edit or closed session interrupts a commit.

For source adapters, implement graph and planGraphEdit together. The planner
must be pure, reject unsupported operations and validate the complete batch
without executing it. A ready preview cannot predict evaluator failures.
The session evaluates the final candidate once. Rejection after evaluation
retains the previous document and history but advances the revision so late
replies cannot apply. A successful batch creates one undo entry.

The command vocabulary describes possible actions across adapters. A backend
can reject unsupported commands. Existing card and wire methods remain
available while adapters migrate.

Use `serializeGraphEdit` before transport. Numbers must be finite.
Negative zero is rejected because JSON would turn it into positive zero.
A source candidate that moves a name between step IDs needs confirmation in
Code. The first affected ID identifies the pending card when one exists.
The optional third session constructor argument reports synchronous subscriber
errors. Neither a listener nor its error reporter can veto a committed edit.

### Bike graph commands

Bike plans each command against the previous command’s source. It reparses
references and ranges without running a query. Only the final source is
evaluated. Create uses the component key (for example `bike.sum`) and an
optional producer on the `result` output. Insert uses `bike.filter` with
one threshold string on a sum’s `table` input. Bypass removes the filter
and reconnects all consumers to its input. Swaps require two connected
inputs. Deleting a producer writes `missing()` for required tables and
resets connected thresholds to 200. Blocked steps have no projected output.
Version 6 files use assignment annotations `:alternate` and `:secondTotal` to retain
surviving slot identities. A standalone @bike:external directive retains
an imported dataset after deleting its source. Comments never set IDs. Other unsupported operations
return a rejection. Number literals may use digit strings to keep leading
zeroes. Code comments and line endings survive the edits.

### Contextual discovery

Implement `GraphDiscovery.discover` on the backend. Use `discoverGraph` with
the current applied graph, its local planner and a pure descriptor provider.
Read-only adapters can pass `undefined` for the planner. The SDK checks the
graph, revision and ports before listing components and returns `unavailable`
for connection previews without a planner.
Supply source, append or insert context to list compatible components.
Each descriptor key identifies the operation in that context. Pass the
producer or target alongside the key when constructing an edit. An append answer names
its output in `producer` on every descriptor. A source answer can also offer components
that extend a card, and then names that card's output. `session.calls.start(descriptor)`
adds any of them. `discoverGraph` sets it for append. Use `withProducer` for answers that
come from a server. A session answers `conflict` while `canEdit` is false for a write or a
draft, so ask again once it is true.

Live argument choices are optional. Implement `GraphDiscovery.controls` only
where the backend permits execution. Resolve the component key, receiver
and feed IDs against the confirmed graph. Ordinary discovery must never run
a control request. Ask for consent before execution and enable
`automaticControls` only while that consent applies. Studio offers Load
choices on existing cards and refreshes newly created cards automatically
when authorized.

Return `controls` with per-argument editors or messages, `unavailable` with
recovery advice, or `conflict` for a stale request. Set `retryable` to false when
the user must take another action before trying again. An argument's own
message can set it to false too, when asking again would give the same
message. Retry keeps successful
sibling choices for the same request. Honor the optional abort signal when a
card is discarded or its inputs change. Publish a new `controlUpdates`
snapshot string when metadata changes independently of graph edits.
Studio discards outdated choices and refreshes authorized cards.

Use `qualifiedName` to distinguish similar labels and `documentation` for
plain text help. A component with an `unavailable` explanation is visible
but cannot be submitted. An argument's `type` and `defaultExpression` are
display metadata. Never execute them in the client. Leave optional arguments
blank to use backend defaults. The adapter validates the key and arguments
again on commit.

A targets query returns every input with its command and preview in one
response. Show unavailable reasons and submit only ready commands using
the original request revision and graph ID. The backend checks again at
commit. A move from a connected input previews an atomic swap.

A `sources` query asks the reverse: which outputs can feed an input. An `actions` query
returns what can be done with a card: bypass, move and delete, each with its command and
preview. `discoverGraph` answers both with the planner. Pass the session's capabilities as its
last argument, so that it offers only actions that the project has. One that is unavailable for
now is refused with its reason. Set `insertable` on an input if an `insert` query for it
returns components. The canvas then shows a **+** on the wire, or **Insert step** in the menu
of the input. Inserting sends the descriptor's `defaults` as its values.

Use one `DiscoveryCursor` per interaction for asynchronous queries. Cancel
outstanding requests with `cancel()` when the menu closes or the document changes. Newer
queries supersede earlier ones even at the same revision. Results include
the original graph ID and revision for later submission. Stale responses
and errors are ignored. Current errors propagate to the caller. A current
conflict signals that the client needs to refresh the graph before retrying.

### Revision-scoped results

Execution is optional. A source adapter can project previously computed
values with `results(snapshot)`. Each entry identifies an output port.
The session validates those references, detaches the values and caches
the frozen batch for that applied revision. An output can be absent.
Reading results never starts an evaluation. Drafts, pending edits, closed
sessions and backends without result projection return `undefined`.

Use `resultFor(graph, results, port)` to ignore a response from a different
graph or revision. Undo and redo restore values under a new revision.
A structured backend without execution needs no results interface.

Adapters that project results must use a fresh graph ID whenever a new
session restarts the revision counter. Keep that ID stable within the
session. Reusing an ID and revision for a different evaluation would let
a retained batch match the wrong graph. Bike generates a new ID on open.

The card and Inspector use the same result
batch on every project. Match each step ID to a graph node with one output. A missing output,
invalid payload, kind mismatch or mismatched batch shows Result unavailable.
The same applies when an adapter disables execution or has no results hook.
The last confirmed results stay in sight, marked stale, while Code is a draft or an edit runs.
A step with an entry in `diagnostics` shows that message instead of a result.

A results hook must return an array. Row IDs and column IDs must each be
unique within a table. A malformed output invalidates the whole batch.
For numeric NaN and infinities, tablePreview uses the text labels
`NaN`, `Infinity` and `-Infinity` in both samples and profiles. These
labels count as text, including when the same string occurs in the input.
The adapter keeps its original values for downstream operations.
The session leaves failed projections uncached so a later read can recover.

### Structured example

`StructuredGraph.create(graphId)` creates an empty local graph. Give each
new document its own unique ID. The example supports Table and Number
sources, Filter with an optional numeric minimum, and Join with an optional
right input. It has no Code view or evaluator. Use discovery to obtain
component keys, arguments and defaults. Call `subscribe(listener)` to hear
about each committed edit, undo and redo before the action settles. A rejected
edit announces nothing. `undo()` and `redo()` return the restored graph, or
`undefined` when there is no step to take. Every listener hears each revision
once. If a listener edits, the edit applies at once and is announced when every
listener has heard the earlier revision. Until then `readGraph()`,
`historyPosition`, `canUndo` and `canRedo` stay at the revision being announced.
`save()`, `discover`, previews, commits and the graph returned by `undo()` and
`redo()` already use the latest one.

Set an optional input to `unbound` to clear it. Delete resets optional inputs
and marks required table inputs as `missing` until repaired. Native files
encode that state as `missing()`. Bypass replaces every use of a filter with its
upstream table. Move bypasses that filter then inserts it on a connected
table input, keeping its ID and minimum. Only the final batch must be a
valid acyclic graph. Explicitly clearing required inputs and incompatible types
are rejected. Undo and redo advance revision and never recycle IDs.

`save()` returns native JSON. `StructuredGraph.open(text)` validates the
document and restores identity, revision and the next ID. History is local
to the session. Cancel gestures before replacing a document. This example
assumes one writer per document and does not coordinate concurrent copies.

A blank Filter minimum starts unbound. Moving a filter to an existing
consumer detaches its other consumers. Discovery filters components by
the published graph. Batch edits validate binding types on the final graph.
A document at the maximum safe integer revision remains readable and can
be saved, but edits and history are disabled.

### Source-backed controls

Supply `graph`, `planGraphEdit`, `components` and `capabilities` together.
`sourceSession` needs all four to present a `WorkflowSession` to the canvas, and its
capabilities decide which controls appear.
`stepGraph` projects steps to a graph. Its `insertable` option marks the inputs that
a step fits on. `complete` supplies completions in Code, for a selection given as offsets in
the applied source. The app no longer calls
`patch`, `planConnection`, `operations` or `reconnect`, or reads `insert` and `replacements` from a
step. They will be removed.

Use one output per step, matching node and step IDs, and input IDs matching
arguments. Match Operation.component.key to the descriptor key within each
producer context. The existing operations provide menu order, stable
selection IDs and local field validators. Discovery supplies the available
descriptors. The canvas picker combines sources and append operations.

Wire gestures request all targets once and submit the previewed command.
Reopen a connection menu after a failed evaluation to refresh its previews.
The menus of a card and an input, and the picker that inserts a step, ask again
themselves and stay open with the reason.
Forms capture the applied revision on open. After a failed evaluation the
submitting form can retry while the original snapshot remains current.
After a conflict, reopen the control to work against the current graph.

### Additional component search

A components reply with `version` enables additional discovery in the same graph, revision and context. Send that version in `search` with `text`, or empty text and saved `keys` for favourites. Pass `next` as the next `offset` until omitted. The version identifies the ordered index and may change without a graph edit. On conflict, discard stale pages and reopen the picker to refresh discovery.

### Project CSV arguments

An argument with `file.accept` set to `.csv` offers a file chooser. Its optional `file.name` is the display name of the confirmed copy. Studio keeps one selected file on the draft and passes it as `GraphEdit.attachment` with the argument index at submission. The corresponding value is the exported placeholder `selectedFile`. The adapter must check consent, revision and argument support and replace the placeholder with its project reference. Never interpret display names as paths. The current Enso adapter offers this for static source arguments accepting both Text and File. Live control queries use the optional `draftName` to exclude references to the pending binding.

### Nested choices

A discovery adapter can provide `argumentForm(editor, current)` for an expression argument with live metadata. Return labelled choices with ordered fields and an optional exact selection. Each field accepts listed tokens and, when marked numeric, a decimal operand. Return undefined for unsupported editors and from `encode` for incomplete or invalid selections. The shared card submits one encoded value through its normal edit path on Apply. Adapters remain responsible for source validation and readback.

Set `ArgumentForm.obsolete` when a recognized saved selection refers to a missing option. If no choices remain, return an empty choices list with this flag so Studio can show the warning alongside the saved expression.
