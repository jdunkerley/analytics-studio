# Analytics Studio SDK

The contracts between Studio's interface and the engines behind it. It is
TypeScript without a framework, and depends on neither React nor a browser.

- [Sessions](#sessions) describes the one interface that the canvas uses.
- [How to add a backend](#how-to-add-a-backend) takes you through a new one.
- The other sections are the reference for graphs, edits, discovery, results and
  the adapters in this repository.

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
used at the moment. Never test which backend supplied a session, or which
properties it has beyond this interface. A test in the app fails if shared
features do.

A session with `consent` runs code that the user wrote. `state.authorized`
says whether they have agreed, and `consent.authorize()` asks them.

A backend that can look up choices for an argument supplies `controls` and
`argumentForm`. Ask on a user action, or unprompted unless `authorized` is false.
Ask again whenever `state.controlVersion` changes.

`createStudioSession(core)` turns a backend's `SessionCore` into the `StudioSession`
that the canvas gets. It adds what every backend shares. `calls` starts and
edits cards that are not complete enough to run. It refreshes them when the graph
moves on and submits them once nothing is missing. `state.calls` lists them beside
the confirmed cards. `undo` and `redo` then take incomplete calls and confirmed
edits in the order they were made. Pass a file as the value of an argument that takes
one. While a queued run would interrupt the user, call `calls.hold()`, and call the
function it returns afterwards. `createStudioSession` closes a backend that it cannot
present, and then throws.

Call `session.discard()` when the user agrees to leave unfinished work behind. It drops the Code
draft and every call that is not confirmed, also those that `redo` could bring back. Confirmed
edits and their history stay, so a project can remain open behind another one. An edit that is
already running goes on, and a call that is refused comes back with the reason.

# How to add a backend

A backend needs an adapter that implements `SessionCore`, and an entry in the File menu
that opens it. Everything on screen is shared: the shell, the canvas, cards, wires, menus, the
component browser, Code, the Inspector and the project dialogs. If one of them lacks something
that your backend needs, extend it once for all backends. Do not add a control or a branch for
yours.

[session-shape.test.ts](../src/features/session-shape.test.ts) reads the source of the shared features and
fails if they

- import anything outside a short list, which has no adapter and no engine in it,
- use an export of this package that belongs to one kind of backend,
- ask for a property or a class of a session. `in` is refused everywhere, because any name can stand for a
  session or a part of it. Exempt are only `"member" in step`, `"result" in step`, and `in` on the plain names
  `window`, `navigator`, `event` and `nativeEvent`, or
- name a backend or a project of the File menu, in a text, an identifier or a regular expression.

You have nothing to do for it. It takes the names of the projects from the File menu, and refuses an
import of your adapter without knowing it. If your backend has a word of its own, such as the name
of its engine, add it to `backends` there, so that the test finds it in other names too.

[number-session.ts](../src/test/number-session.ts) is a complete backend of about 200 lines, which
holds a list of numbers in memory. [Its test](../src/number-session.test.tsx) takes the steps below,
and then uses it on the real canvas. Copy it as a start.

## 1. Choose what to build on

| Your backend                                  | Start from                                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Evaluates source text as a whole, in the page | `sourceSession(engine)` around a `WorkflowSession`. See [Source-backed adapters](#source-backed-adapters) and [bike-session.ts](../src/bike-session.ts). |
| Holds a graph without source text             | `SessionCore` itself. See [number-session.ts](../src/test/number-session.ts) and [structured-session.ts](src/structured-session.ts).                     |
| Runs elsewhere and answers over a connection  | `SessionCore` around your client. See [enso-session.ts](../src/enso-session.ts), and `DraftSession` for Code that the server applies.                    |
| Only shows a workflow that has been evaluated | `readOnlySession(graphId, snapshot)`. There is nothing to implement.                                                                                     |

The adapter translates in both directions. The app never sees the syntax, the types or the wire
format of an engine.

## 2. Show a graph

Return one `SessionState` from `read()`. It must be the same object until something changes, because
the canvas compares it.

- `graph` lists the nodes with every producer before its consumers. Keep a node's ID through a
  rename, an edit and an undo. `revision` grows with every change, also with an undo. Use a new
  `graphId` for every session, because revisions start again. `graphEdges(graph)` checks the
  structure and throws if it is wrong.
- `capabilities` says what the user can do. Start with `code: "none"`, `execution: false` and
  `history: false`, and add the rest as you build it.
- `document` holds source and its steps. Leave it out if there is no source. A card without an
  expression shows its inputs as buttons.
- `history`, `logs` and `connection` complete the state.

## 3. Accept edits

A `GraphEdit` names the graph, the revision that it was made for, and one or more commands. Write one
function that checks the whole edit and works out the next version. Use it in `preview` and in
`commit`, so that both refuse the same things.

| Answer      | When                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conflict`  | Another graph or revision, a write or a draft that blocks edits, or a closed session.                                                                      |
| `rejected`  | The edit is not possible. `message` is shown to the user, so write it for them.                                                                            |
| `unchanged` | It would change nothing.                                                                                                                                   |
| `ready`     | From `preview` only, with a description and the nodes that it affects.                                                                                     |
| `committed` | From `commit`, with the new revision, and in `affected` the nodes that the edit created and removed, and those that its commands name and that it changed. |
| `unknown`   | The edit was sent and no answer came. Use it only if the backend may have saved it anyway.                                                                 |

An edit whose only command is a `create` names its new node first in `affected`. That is what a call sends. The card
with that ID replaces it, and `calls.start` resolves with the ID. Without it the card is there, but nothing
connects it to the call. In any other edit the order says nothing. You may also list other
nodes, such as the consumers of a renamed step, but you do not have to. The suite does not ask that each of
those changed.

Replace the whole state at once and call `notifySubscribers(listeners)` once, before the promise
resolves. If the backend has to wait, publish `pending` first and refuse other writes until it has
finished. The canvas then marks its results as stale and disables its controls. One edit is one step
for `undo` and `redo`, however many commands it has.

## 4. Offer components and actions

The canvas asks `discover` for everything that it lists. Pass the request to `discoverGraph` with your
graph, your planner, a function that lists components, and your capabilities. It answers every kind of
query, and finds out what is possible by previewing it. A remote backend can answer the queries itself.

| Query     | Used by                                                    | Answer                                          |
| --------- | ---------------------------------------------------------- | ----------------------------------------------- |
| `source`  | **Add source**                                             | Components without an input                     |
| `append`  | The **+** on an output                                     | Components that take this output                |
| `insert`  | The **+** on a wire, **Insert before** and **Insert step** | Components that fit between two cards           |
| `targets` | Dragging an output, and **Connect to an input…**           | Every input, with the reason if it does not fit |
| `sources` | The menu of an input                                       | Every output that could feed it                 |
| `actions` | The menu of a card                                         | Bypass, move and delete, with reasons           |

A `ComponentDescriptor` names the component and its arguments. Put the same descriptor on a node as
`parameters`, with its values as `defaults`, and the card shows a field for every argument.

## 5. Check the contract

The suite checks the rules that the canvas relies on. Run it in Vitest against the adapter, and against
the adapter inside `createStudioSession`, which is what the canvas gets.

```ts
import {
	createStudioSession,
	type GraphCommand,
	type SessionCore,
} from "@analytics-studio/sdk";
import {
	editingContract,
	readingContract,
} from "@analytics-studio/sdk/session-contract";
import { numberSession } from "@/test/number-session"; // Your adapter.

let count = 0;
const create = (): GraphCommand => ({
	kind: "create",
	operationId: "number",
	name: `number${++count}`,
	values: ["1"],
});
function fixture(session: SessionCore) {
	const edit = (...commands: GraphCommand[]) => {
		const { graphId, revision } = session.read().graph;
		return { graphId, baseRevision: revision, commands };
	};
	return {
		session,
		failedEvaluation: "rejects" as const,
		edit: () => edit(create()),
		refused: () => edit({ kind: "delete", nodeIds: ["absent"] }),
		batch: () => edit(create(), create()),
	};
}
readingContract("Numbers", () => numberSession("numbers"));
editingContract("Numbers", () => fixture(numberSession("numbers")));
editingContract("Numbers in Studio", () =>
	fixture(createStudioSession(numberSession("numbers"))),
);
```

The functions that open a session may be asynchronous. A fixture must
open with empty history, and the suite closes its session. Set
`failedEvaluation` to `rejects` if a failed evaluation leaves the document as
it was. Set it to `commits` if the edit is kept, with a `diagnostics` entry and
no result for each failed step. The suite can only check that choice when the
fixture supplies `hold`. The other members of a fixture each turn on more rules.
Rules without theirs are reported as skipped, so read the list of skips.

| Member         | Supply it if                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `batch`        | The backend accepts several commands in one edit.                                                                                                                                                                                           |
| `create`       | Every component needs a value from the user. It gives an edit with one `create` command. Without it the suite looks for a component that needs none, adds that, and skips the rule if every one needs a value. It fails if none is offered. |
| `hold`         | Its writes wait. The suite pauses one and lets it end or fail.                                                                                                                                                                              |
| `lose`         | The reply to a write can be lost.                                                                                                                                                                                                           |
| `code`         | It has Code that can be edited.                                                                                                                                                                                                             |
| `abandonsCode` | Newer text or a discard abandons Code that is already running.                                                                                                                                                                              |
| `released`     | It holds something that `close` has to release.                                                                                                                                                                                             |
| `cards`        | The session comes from `createStudioSession` and has cards.                                                                                                                                                                                 |

This entry point imports Vitest. `@analytics-studio/sdk/lenient-backend` is a small in-memory backend
that commits failed evaluations. Lint rejects both in the app outside tests.

## 6. Register a provider

Add an entry to [studio-providers.ts](../src/studio-providers.ts). No other file of the app names your
backend. One browser test lists the entries of the File menu, in
[enso-client.spec.ts](../e2e/enso-client.spec.ts), so add the label there as well.

```ts
{
	label: "Numbers",
	stays: true,
	open: async () =>
		createStudioSession(numberSession(crypto.randomUUID())),
},
```

The project is then under **File**. `open` gets an `AbortSignal`, which ends when the user leaves before
the project is there. If it rejects, the user sees the message with **Retry**. `stays` keeps the
project loaded behind another one, with its undo history. Without it the session is closed on leaving.
`note` is shown beside the name of the project.

## 7. Add what else the backend can do

Every other member is optional. The interface follows from what you supply.

| Supply                        | The interface then                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createSource`                | Shows **Add source**, which sends `create`. A reason disables it and is its tooltip.                                                                                                       |
| `append`                      | Shows a **+** on every output, which sends `create` with a `producer`. A reason works as above.                                                                                            |
| `parameters` on a node        | Shows a field for every argument, which sends `configure` with all values. Declare `configure` too. The fields depend on `parameters` alone, so leave it out where nothing can be changed. |
| `rename`, `setExpression`     | Makes names or expressions editable in place. An expression with `editableValue` on its step sends `setValue`.                                                                             |
| `connect`                     | Lets the user drag wires and connect or swap inputs from menus, which sends `setInput` and `swapInputs`.                                                                                   |
| `insert` and `insertable`     | Shows a **+** on the wire of an input that is `insertable`, and the entries that insert a step.                                                                                            |
| `bypass`, `move`, `delete`    | Lists them in the menu of a card, with the reason if one is impossible. `delete` also adds the trash icon and the **Delete** key.                                                          |
| `history`                     | Shows **Undo** and **Redo** in **Edit**.                                                                                                                                                   |
| `execution` and `results`     | Shows a result on every card and in the Inspector, and **Logs**. Without `execution` the Inspector says that the project has no results.                                                   |
| `diagnostics`                 | Shows the message on the card in place of a result, for a backend that keeps an edit whose evaluation failed.                                                                              |
| `code: "read"`, `document`    | Shows **Code** without editing.                                                                                                                                                            |
| `code: "draft"`, `source`     | Makes Code editable, with a live status, stale results while there is a draft, completions, and a question before leaving. See [Code](#code).                                              |
| `consent` and `authorized`    | Asks before the first run, and shows **Enable live editing** while there is a draft and no consent.                                                                                        |
| `controls` and `argumentForm` | Looks up live choices for the arguments of a card. See [Contextual discovery](#contextual-discovery).                                                                                      |
| `files`                       | Adds **Open Project** and **Export project** to **File**, and **New Project** if it can `create` one. Saves in the browser, and restores on the next visit. See [Files](#files).           |
| `connection: "lost"`          | Shows a banner, marks results as stale and blocks edits. What was read stays in sight.                                                                                                     |

## 8. Run the shared interactions

[session.spec.ts](../e2e/session.spec.ts) runs one list of interactions on every project through the File
menu. To add yours, change three files:

1. [session-suite.ts](../e2e/session-suite.ts): add its name to `StudioName`.
2. [session-studios.ts](../e2e/session-studios.ts): describe it as a `Studio`. That holds names and values,
   never behaviour. `open` has to bring up each of the four starting workflows.
3. [session.spec.ts](../e2e/session.spec.ts): add it to the loop at the end, and what it cannot do to
   `skips`, with the reason. The suite tries every skip and fails once it is possible.

A project with a server also needs something that answers for it in continuous integration, as
`serveDouble` does for Enso.

The suite expects a backend that can add two sources, add a component to an output, connect and swap
inputs, edit an argument and refuse a value, rename, and undo. Only these interactions can be skipped,
because only they can check that a skip still holds: 3 (a call with a missing input), 6 (an optional
argument), 11 (delete a card that another one uses), 12 (insert and bypass), 13 (Code), 17 (files) and 18 (an
edit that takes a while). A backend that has what one of them checks has to run it. Interaction 19 (leave a
changed argument for another control) needs a `leave` entry: an argument with a selector before its text
field, the button after it, and a field on another card.

A backend without wires, like the example, passes 1, 4, 5, 14, 15 and 16, and can skip 3, 6, 12, 13, 17 and
18 if they do not apply. These it cannot run, and cannot skip either:

| Interaction                     | Needs                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 2 and 10                        | A **+** on an output, and components for it                                                                                         |
| 7 and 8                         | Outputs and inputs that can be connected                                                                                            |
| 9                               | More than two **+** buttons on the canvas, so also one on an output                                                                 |
| 3, if a component needs a value | A missing input that an output can fill. The check behind the skip takes any "Missing …" on a card for one                          |
| 11, if it can delete            | A card whose deletion leaves an input of another card missing                                                                       |
| 19                              | An argument with a selector before its text field, a button after it, and a field on another card. The example has no such argument |

To include such a backend, make `table`, `components`, `connect`, `swap`, `leave` and the `consumer` of `remove`
optional in `Studio`, and let these interactions leave out what a project does not have, or give them a
`possible` check. The checks behind the skips of 3 and 11 also read `table`, and that of 11 needs a card to
select, so give them another card there. Do that once for every project, in the same pull request. Until then, use the backend on
the canvas in a unit test, as [number-session.test.tsx](../src/number-session.test.tsx) does.

# Code

`source` holds Code as a draft. `change` replaces the text and never runs it. `submit` evaluates and
commits it. The editor submits when the draft becomes `editing`, after `submitDelay` milliseconds
without typing. It follows `state.draft` and not the result of `submit`, because newer text can be left
over.

A `conflict` cannot be submitted. `discard` clears it if the backend has the newer document. Otherwise it
stays, with the text of the confirmed document and a `diagnostic` that says what to do. Leave text whose
evaluation was refused as `invalid`, because an editor submits every new `editing` draft. A submission can
also be `rejected` because nothing was sent, as after a lost connection. Then the draft may stay `editing`.

A `confirm` result lists names that would move between steps. Submit again with that list as
`confirmRenames` to accept them. If the draft has another list by then, it asks again. `complete`
offers text to add to the end of Code, for a selection given as offsets in the confirmed source.

# Files

A project that can be saved supplies `files`. `serialize()` gives the confirmed project as text
and `prepare(text)` checks a file before anything is replaced. It throws with a message for the user if
the text is not such a project, and says in `missingInput` if the user has to supply data. `storageKey`
says where the browser keeps it, and `fileName` how an export is called. `create` starts an empty project,
and `csv` and `paste` start one from a table. `dataLabel`, `dataNote` and `pasteExample` are the texts about
data in the dialogs, which only your project can word. Every session that `files` opens belongs to the caller, who
closes it. A project without `files` shows no file controls.

The project bar does the rest for every project: it saves after each edit under a browser lock, never
over text that it does not know, and asks before it replaces anything.

# Adapters in this package

- `structuredSession(graph)` presents a `StructuredGraph`. It
  follows edits made directly on the graph too. An edit publishes before
  `commit` returns, so it never appears as pending. An edit that a subscriber
  commits during a notification applies at once. It is announced after the
  earlier revision and before its promise resolves. The session listens to its
  graph until you close it.
- `sourceSession(engine)` presents a `WorkflowSession`. While an edit is being
  evaluated it keeps showing the last confirmed document with
  `pending` set. A failed evaluation returns `restored`, the revision at which
  the same document can be edited again. Code evaluated directly on the engine
  appears as a draft that you can submit or discard. See
  [Source-backed adapters](#source-backed-adapters).
- `readOnlySession(graphId, snapshot)` presents a copy of an evaluated snapshot. List
  steps in dependency order and pass a fresh graph ID for each session. It
  throws if a wire refers to a missing or later step.

# Graph snapshots

`state.graph` is the last confirmed graph. Reading it never runs the workflow.
Treat the graph ID and revision as a pair. Opening a project again creates
a fresh scope, even for the same file.

A `GraphSnapshot` needs no source, execution or result data. List nodes in dependency order and keep independent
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
describe features, not whether an action is currently available. Read
`state.history` for that. They repeat what `state.capabilities` says, which is
what the interface reads. `WorkflowSession` copies only declared graph fields before caching them. Keep
adapter-specific metadata outside this boundary.

## Graph edits

Send a graph ID, base revision and ordered commands to a session. An empty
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
rejects the commands that it does not support, and does not declare their capabilities.

Use `serializeGraphEdit` before transport. Numbers must be finite.
Negative zero is rejected because JSON would turn it into positive zero.
A source candidate that moves a name between step IDs needs confirmation in
Code. The first affected ID identifies the pending card when one exists.
The optional third argument of the `WorkflowSession` constructor reports synchronous subscriber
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

`discover` answers what fits where. Use `discoverGraph` with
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

Live argument choices are optional. Supply `controls` only
where the backend permits execution. Resolve the component key, receiver
and feed IDs against the confirmed graph. Ordinary discovery must never run
a control request. Ask for consent before execution, and set `state.authorized`
only while that consent applies. Studio offers Load
choices on existing cards and refreshes newly created cards automatically
when authorized.

Return `controls` with per-argument editors or messages, `unavailable` with
recovery advice, or `conflict` for a stale request. Set `retryable` to false when
the user must take another action before trying again. An argument's own
message can set it to false too, when asking again would give the same
message. Retry keeps successful
sibling choices for the same request. Honor the optional abort signal when a
card is discarded or its inputs change. Publish a new `state.controlVersion`
when metadata changes independently of graph edits.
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

### Source-backed adapters

`WorkflowSession` keeps revisions, history and evaluation for a backend whose project is
one source text. It gets an `EvaluationAdapter`, and `sourceSession` presents it to the canvas.

| Hook               | What it does                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `evaluate(source)` | Runs a text and resolves with its steps and logs. Reject with a message for the user. It can be called again before it has answered. Only the newest answer counts. |
| `graph`            | Projects an evaluated document. It must succeed for every document that `evaluate` accepts. `stepGraph` does most of it.                                            |
| `planGraphEdit`    | Rewrites the source for a whole edit, or throws the reason. It runs nothing.                                                                                        |
| `components`       | Lists what fits at a source, an output or a wire.                                                                                                                   |
| `capabilities`     | Says what the user can do with this document.                                                                                                                       |
| `results`          | Projects values that the evaluation left on the steps. `stepResults` does it for one output per step.                                                               |
| `complete`         | Offers completions in Code, for a selection given as offsets in the applied source.                                                                                 |
| `close`            | Releases the engine.                                                                                                                                                |

`sourceSession` needs `graph`, `planGraphEdit`, `components` and `capabilities` together.
Use one output per step, and give nodes the IDs of their steps and inputs those of their
arguments. The `insertable` option of `stepGraph` marks the inputs that a step fits on. The key of
a component identifies it in the context that it was offered for.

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

A session can supply `argumentForm(editor, current)` for an expression argument with live metadata. Return labelled choices with ordered fields and an optional exact selection. Each field accepts listed tokens and, when marked numeric, a decimal operand. Return undefined for unsupported editors and from `encode` for incomplete or invalid selections. The shared card submits one encoded value through its normal edit path on Apply. Adapters remain responsible for source validation and readback.

Set `ArgumentForm.obsolete` when a recognized saved selection refers to a missing option. If no choices remain, return an empty choices list with this flag so Studio can show the warning alongside the saved expression.
