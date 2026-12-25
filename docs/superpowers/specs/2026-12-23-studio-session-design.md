# One session interface

Status: approved by the owner on 24 December 2026. See
[Approved decisions](#approved-decisions). Tracked in epic #82, with one
sub-issue per slice. All twelve slices are built. See the
[evidence](#evidence-at-the-end-of-the-epic) and
[what remains](#what-remains-after-the-epic). "Today" describes `main` at 3f4ee32, where this work
started.

## Goal

Every project reaches the shared Studio canvas through one SDK interface,
`StudioSession`. The canvas receives one state and one set of actions. It
never tests which kind of session it was given. A backend describes what
it can do with capabilities, and translates requests in its own adapter.

This completes the "One canvas contract" section of the
[inline argument widgets spec](2026-12-21-inline-argument-widgets-design.md),
which asked for this interface and for the same interaction tests against
all three projects. Neither exists yet.

## Where we are

Four shapes reach the shared workflow UI today.

| Project                | What it supplies                                                                               | Host                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------- |
| Bike trips (read-only) | A bare `WorkflowSnapshot`                                                                      | `Workflow`                             |
| Filtered bike trips    | `WorkflowSession`, plus legacy `StepEdit`, `Connection` and `Operation` paths                  | `Live` → `Workflow`                    |
| Structured graph       | `CanvasEditor`, wrapping the concrete `StructuredGraph` class and a `changed` callback         | `StructuredProject` → `WorkflowCanvas` |
| Enso tables            | `RemotePicker` through the `AsyncComponents` context, built from the app's `Project` interface | `Connected` → `Workflow`               |

Consequences in the code:

- `add-step.tsx`, `outputs.tsx`, `step-edit.tsx`, `step-view.tsx` and
  `graph-edit.ts` contain property tests on the session: `"editor" in`,
  `"read" in`, `"discovery" in`, `"operations" in`, `"graphControls" in`,
  `"readGraph" in`.
- The same distinction survives under other names. `CallAdapter` has
  `local` and `immediate` flags, and `WorkflowCanvas` branches on `local`,
  `remote` and two example contexts.
- Structured has a second host, with its own node dialog, File items,
  persistence and unload guard. It has no Inspector.
- Three mechanisms report change: `subscribe` on Bike and Enso, a
  `changed` callback on Structured, and replaced context values on Enso.
- Two mechanisms hold a Code draft: `WorkflowSession` itself for Bike and
  `DraftSession` for Enso. `SourceEditor` has a branch for each.

PR #68 changed the shared cards and Enso editing. It has merged and is the
base for this work. No other pull requests are open.

## Scope

- One asynchronous session interface in the SDK, with capabilities.
- Adapters for the read-only example, Bike, Structured and Enso.
- Structured running through the shared `Workflow` host.
- Removal of the legacy step-edit paths, the property tests and the
  equivalent flags and contexts.
- One interaction suite that runs against Bike, Structured and Enso.

## Non-goals

- Protocol versioning or a schema for `/api/studio`. Requests, responses
  and server behaviour stay exactly as they are.
- Typed argument values or a widget registry. Values stay strings.
- An execution model, visualisations, and canvas pan or zoom.
- New backend operations. Enso gains no delete, insert, bypass or move
  here. See [Shared gaps](#shared-gaps).
- Changes to source grammars, file formats or storage keys. Existing
  saved projects must open unchanged.

[Room for later work](#room-for-later-work) explains how the interface
avoids blocking the first three.

## Approaches considered

### A. Small adapter core with shared behaviour on top (approved)

Each backend implements a narrow `SessionCore`: state, discovery, preview,
commit and history. One SDK function, `createStudioSession(core)`, adds
what must behave identically everywhere: incomplete calls, the order of
undo between incomplete calls and confirmed edits, and the rule for when
edits are accepted. The UI sees only the resulting `StudioSession`.

- Keeps the tested parts: `WorkflowSession` as Bike's evaluation engine,
  `StructuredGraph`, `DraftSession`, `CallSession` and the Enso transport.
- Shared rules exist once, and can be tested without React.
- Cost: old and new shapes coexist until the canvas has migrated.

### B. One session engine for all backends

A single SDK class owns revisions, history, drafts and evaluation, and each
backend supplies only load, plan and evaluate functions.

- Least code at the end and the strongest guarantee of uniform behaviour.
- Rejected. The backends place authority differently. Enso's server owns
  revisions and history and can roll back. Bike supersedes evaluations in
  the page. Structured commits without evaluating. A single engine must
  absorb all three, which means rewriting working conflict and recovery
  code and probably changing the Enso protocol, which is out of scope.

### C. Normalise in the app

Extend `callAdapter` in `graph-edit.ts` until it hides every difference.

- Smallest diff, with no SDK change.
- Rejected. The contract would stay private to one screen, so a new
  backend would still have to imitate one of the existing shapes. The
  legacy SDK surface and second host would remain.

## The interface

Signatures are normative in shape. Names can change in review.

### State

```ts
export interface SessionState {
	/** Last confirmed graph. Stays readable during drafts, writes and disconnects. */
	readonly graph: GraphSnapshot;
	readonly capabilities: SessionCapabilities;
	/** Confirmed source and its steps. Absent when the project has no source. */
	readonly document?: WorkflowSnapshot;
	/** Results for this graph revision only. */
	readonly results?: GraphResults;
	/** Why steps of the confirmed document have no result. Never about a draft. */
	readonly diagnostics?: readonly StepDiagnostic[];
	readonly logs: readonly string[];
	/** Unconfirmed Code. Its presence blocks graph edits. */
	readonly draft?: SourceDraft;
	/** The graph edit or history step in progress. Code submissions report through draft.status. */
	readonly pending?: {
		readonly kind: "edit" | "history";
		readonly nodeId?: string;
	};
	readonly connection: "open" | "lost" | "closed";
	/** Whether the user has agreed to run code. Present only when the session has consent. */
	readonly authorized?: boolean;
	/** Changes when live choices have to be asked for again, even at the same revision. */
	readonly controlVersion?: string;
	readonly history: {
		readonly position: number;
		readonly canUndo: boolean;
		readonly canRedo: boolean;
	};
}

export interface StepDiagnostic {
	readonly nodeId: string;
	readonly message: string;
}

export interface StudioState extends SessionState {
	readonly calls: CallState;
}

/** The only rule for whether a new graph edit can be submitted. */
export function canEdit(state: SessionState): boolean {
	return state.connection === "open" && !state.pending && !state.draft;
}
```

`diagnostics` is for a backend that commits an edit whose evaluation failed.
See [rule 4](#contract-rules). No backend in this feature does, so they all
omit it. [Slice 9](#9-code-results-and-inspector) shows it to the user.

A diagnostic is not the same as a blocked step. `Step.blocked` means that a
required input is missing here or upstream, so the step was never run and has
nothing to report. A diagnostic belongs to a step that was run, or could not run
because a step above it failed. `snapshotResults` leaves blocked steps out, so a
backend may also mark a failed step `blocked` to withhold its result. If a step
has both, its diagnostic is shown instead of the missing input message.

The existing `SessionState` export in `session.ts` is renamed
`EvaluationState` and becomes internal to the Bike engine.

`read()` returns the same object until something changes, so React can use
it as an external store. `state.graph` keeps its identity until the
revision or its control metadata changes. Enso already replaces metadata
at an unchanged revision when suggestions refresh.

### Capabilities

```ts
/** Absent means unsupported, so hide the control. A reason means not now. */
export type Availability = true | { readonly unavailable: string };

export interface SessionCapabilities {
	readonly code: "none" | "read" | "draft";
	readonly execution: boolean;
	readonly history: boolean;
	readonly createSource?: Availability;
	readonly append?: Availability;
	readonly configure?: Availability;
	readonly rename?: Availability;
	readonly setExpression?: Availability;
	readonly connect?: Availability;
	readonly insert?: Availability;
	readonly bypass?: Availability;
	readonly move?: Availability;
	readonly delete?: Availability;
}
```

Shared UI reads only `state.capabilities`. `GraphSnapshot.capabilities`
stays unchanged because the Enso server sends it. The Enso adapter
translates it. A capability names something the user can do. Flags that
identify a backend or its timing are not allowed.

|                              | Read-only | Bike                                     | Structured | Enso editing | Enso preview                                |
| ---------------------------- | --------- | ---------------------------------------- | ---------- | ------------ | ------------------------------------------- |
| `code`                       | read      | draft                                    | none       | draft        | read                                        |
| `execution`                  | yes       | yes                                      | no         | yes          | yes                                         |
| `history`                    | no        | yes                                      | yes        | yes          | yes                                         |
| `createSource`               | –         | yes, or a reason when all slots are used | yes        | yes          | –                                           |
| `append`, `configure`        | –         | yes                                      | yes        | yes          | yes, `take` and `row_count` rules unchanged |
| `rename`                     | –         | yes                                      | yes        | yes          | –                                           |
| `setExpression`              | –         | yes                                      | –          | yes          | –                                           |
| `connect`                    | –         | yes                                      | yes        | yes          | –                                           |
| `insert`, `bypass`, `delete` | –         | yes                                      | yes        | –            | –                                           |
| `move`                       | –         | –                                        | yes        | –            | –                                           |

### Actions

```ts
export interface SessionCore {
	read(): SessionState;
	subscribe(listener: () => void): () => void;
	discover(request: DiscoveryRequest): Promise<DiscoveryResult>;
	preview(edit: GraphEdit): Promise<EditPreview>;
	commit(edit: GraphEdit): Promise<EditResult>;
	undo(): Promise<EditResult>;
	redo(): Promise<EditResult>;
	readonly source?: SourceDrafts;
	/** Present when committing runs code the user wrote. A commit asks for it first, however it was started. */
	readonly consent?: { authorize(): boolean };
	/** Live choices for a card's arguments. Can run the user's code. */
	controls?(
		request: ControlRequest,
		signal?: AbortSignalLike,
	): Promise<ControlResult>;
	/** Map a nested editor from `controls` to a form. Runs nothing. */
	argumentForm?: GraphDiscovery["argumentForm"];
	readonly files?: SessionFiles;
	close(): void;
}

export interface StudioSession extends SessionCore {
	read(): StudioState;
	readonly calls: CallActions;
	/** Give up all work that is not confirmed. For a user who agreed to it on leaving. */
	discard(): void;
}

/** Closes a core that it cannot present, and throws. */
export function createStudioSession(core: SessionCore): StudioSession;
```

Every action returns a promise, including on local backends, so callers
have one path. A local backend applies an edit and publishes its new state before
`commit` returns the promise. It therefore never shows a pending state,
which replaces today's `immediate` flag with something observable. The
exception is an edit that a subscriber commits during a notification. It
applies at once, but is announced after the earlier revision and before its
promise resolves.

`GraphEditor` keeps its synchronous preview. It remains the planner used
inside adapters and by `discoverGraph`.

### Edit results

`EditResult` gains a status, and `EditFailure` one optional field.

```ts
/** The edit was sent but no answer came, so the backend may have saved it. */
| { readonly status: "unknown"; readonly message: string }
```

A preview never returns `unknown`, because it sends nothing. Only opening the
project again shows whether an edit with this status was saved.

```ts
| {
		readonly status: "rejected";
		readonly message: string;
		/** The same document is readable again at this revision, so an unchanged value may be retried. */
		readonly restored?: number;
  }
```

Bike advances its revision when evaluation fails. Today `submitForm` and
`onRestored` infer afterwards whether the original document came back. The
session knows this directly. Enso omits `restored`, because a failed edit
leaves its revision where it was. Its argument controls keep their current
rule that Enter does not resubmit an unchanged rejected value. Name and
expression fields follow row 11 of the
[visible differences](#visible-differences) instead: on
every project Enter sends a rejected value again, and blur never does.

### Discovery

`DiscoveryRequest` and `DiscoveryCursor` stay. The additions are:

- `ComponentDescriptor.producer?: PortRef`. A `source` query may return
  components that need a producer. Bike uses this to keep its documented
  canvas picker, which lists "Filter · from stations" beside sources.
  Adapters also set it on `append` results, so `calls.start` needs only
  the descriptor. The Enso adapter fills it in after the reply arrives.
- `GraphPort.typeName?: string` is what the picker's heading calls an output's type. An
  adapter whose `type` only names the kind of result, as Bike's does, leaves it empty.
- `{ kind: "sources"; target: PortRef }` returns the outputs that can
  feed an input, as `TargetChoice` entries named by their step. An output suits an input
  if `compatibleSources` names its step, or if there is no such list and the types match.
- `{ kind: "actions"; nodeId: string }` returns the node's actions. A move is labelled with
  the input that it goes to:

```ts
export interface ActionChoice {
	readonly label: string;
	readonly command: Extract<
		GraphCommand,
		{ kind: "bypass" | "move" | "delete" }
	>;
	readonly preview: EditPreview;
}
```

- `GraphInput.insertable?: boolean` tells the canvas whether to show the
  wire's **+**, without a query per wire. Only the first table of a card has a wire with a
  **+**. Any other insertable input offers **Insert step** in its menu.

`discoverGraph` answers the new contexts by previewing candidate commands,
as it does for `targets`. It takes the capabilities that say which actions exist. The Enso
adapter answers `actions` and `sources`
locally from its capabilities and never sends them to the server.
`immutableGraph` copies graph fields by name, so `insertable` and
`GraphNode.label` must be added there or they are silently dropped.

### Incomplete calls

```ts
export interface CallActions {
	/** Resolves with the card: the committed node, or the call that waits or was refused. */
	start(component: ComponentDescriptor): Promise<string>;
	/** A file is the value of an argument that takes one. `live` marks a live choice. */
	change(
		id: string,
		argument: number,
		value: string | ArgumentFile["file"],
		options?: { readonly live?: boolean },
	): Promise<string>;
	/** Rename a waiting call. */
	rename(id: string, name: string): Promise<string>;
	/** Escape on a rejected value. Returns the restored value, if any. */
	cancelArgument(id: string, argument: number): string | undefined;
	discard(id: string): void;
	/** Argument slots that accept this output, including on waiting calls. */
	targets(producer: PortRef): readonly TargetChoice[];
	/** Keep queued calls waiting while a run would interrupt the user. Returns its end. */
	hold(): (options?: { readonly resume?: boolean }) => void;
}

export interface CallState {
	/** Every card with arguments. Confirmed cards come first and waiting calls last. */
	readonly cards: readonly CallDraft[];
	/** Cards whose values are not confirmed: incomplete, queued, running or refused. */
	readonly drafts: readonly CallDraft[];
	/** Calls that undo or a discard took away. */
	readonly removed: readonly CallDraft[];
	/** The card whose edit is running. */
	readonly pending?: string;
	/** Nodes that calls created, with the live choices each was created from. */
	readonly created: ReadonlyMap<string, CallDraft["liveChoices"]>;
}
```

A card holds its values and its error. `missingArguments` says what it lacks. The
logic comes from `CallSession` and from the effects in `useCalls`
(refreshing choices, retrying discovery, submitting when complete). It
moves into the SDK without behaviour changes. `useCalls` becomes a
subscription. Text typed but not yet submitted stays in the component. An action
does nothing while `canEdit` is false or another call is running.

`StudioSession.undo()` keeps the existing position rules. Each incomplete call
remembers the confirmed history position at which it was started. `undo()`
removes the latest eligible incomplete call, meaning one started at or after
the current position. If there is none, it undoes the latest confirmed edit.
So a wire edit made after a call was started is undone first, and the call
becomes eligible after that. `redo()` mirrors this. A removed call returns once
the confirmed edits before it have been redone, and a new confirmed edit
forgets the removed calls. While a redo runs, a step forward is only taken for that redo
once it reports `committed` at that revision. Once a redo has landed, a second `redo()`
waits for that answer, so that a call comes back before the edits that followed it. Every
undo or redo called while a step waits runs after it, in the order of the calls. Closing the
session settles every step that is still queued with `conflict`. A step that was already sent
is the backend's to settle. `history.canUndo` accounts for both.

Before the first redo has landed, a second one does not wait. The backend answers it, normally
with `conflict`, because one write runs at a time (rule 2). A backend that breaks that rule
and accepts it can still bring back a later edit before the call.

### Code drafts

```ts
export interface SourceDraft {
	readonly source: string;
	readonly baseRevision: number;
	readonly status: "editing" | "pending" | "invalid" | "conflict";
	readonly diagnostic?: string;
}

export interface SourceDrafts {
	/** Milliseconds without typing before the editor submits. Bike 0, Enso 400. */
	readonly submitDelay: number;
	/** Replace the draft text. Never runs code. */
	change(source: string): void;
	/** `confirmRenames` is the list that a `confirm` result gave. Any other mapping asks again. */
	submit(options?: {
		confirmRenames?: readonly Rename[];
	}): Promise<SourceResult>;
	discard(): void;
	/** Offsets are in the confirmed source. Offers nothing while `canEdit` is false. */
	complete?(selection: {
		from: number;
		to: number;
	}): readonly SourceCompletion[];
}

export type SourceResult =
	| EditResult
	| { readonly status: "superseded" }
	| { readonly status: "confirm"; readonly renames: readonly Rename[] };
export interface Rename {
	readonly from?: string;
	readonly to?: string;
}
export interface SourceCompletion {
	readonly label: string;
	readonly append: string;
}
```

The delay is a property of the backend's evaluation cost, not a shape
test. With a delay of 0 the editor submits in the same event, as now.
`confirm` replaces the editor's direct use of `ambiguousRenames`, and
`complete` replaces its use of `Operation.append`.

### Files

```ts
export interface SessionFiles {
	readonly storageKey: string;
	readonly fileName: string;
	/** Label for an optional "Include data" choice on export. */
	readonly dataLabel?: string;
	/** What an export without that data keeps and leaves out, in words. */
	readonly dataNote?: string;
	/** Text for the empty field of a pasted table. */
	readonly pasteExample?: string;
	serialize(options?: { includeData?: boolean }): string;
	/** Validate before replacing anything. */
	prepare(text: string): PreparedProject;
	create?(): Promise<StudioSession>;
	csv?(text: string): TableImport;
	paste?(text: string): TableImport;
}
```

`PreparedProject` and `TableImport` keep their current fields, with `open`
returning a `StudioSession`. Storage keys stay `studio.current` and
`studio.structured`. Enso has no `files`.

## Contract rules

The contract suite checks each rule against every adapter.

1. **Revision guard.** `commit` with a different graph ID or base revision
   returns `conflict` and changes nothing.
2. **One write at a time.** `commit`, `undo` and `redo` return `conflict`
   while `canEdit` is false for a pending write or a draft. After a lost
   connection they return `rejected` with the reconnect message, because nothing
   is sent. After `close` they return `conflict`. `discover` follows the same rule, with
   `unavailable` and the reconnect message after a lost connection. A `commit` refuses
   whatever `preview` refuses, for the same reason, so a caller may skip the preview. On a
   `StudioSession`, an undo or redo called while a redo waits also waits instead of
   answering `conflict`. See [Incomplete calls](#incomplete-calls).
3. **No throwing for expected outcomes.** Actions resolve with a result.
   Only `discover` and `controls` may reject, when the backend does not answer or
   the caller aborts. A backend
   that treats this as the end of the session publishes
   `connection: "lost"` first. It does not have to, because a brief fault
   should not end a session. The session then stays open and the same query
   can be sent again.
4. **Atomicity.** `rejected` and `conflict` say that nothing was saved. A write that
   was saved answers `committed`, even if a subscriber closes the session on hearing
   of it. A write that was sent and never answered is `unknown` instead, for commits, history and Code
   alike. The state keeps the last confirmed document. A **rejected** commit leaves the document and history as they
   were. It may advance the revision, and then reports `restored`. A backend
   may instead commit an edit whose evaluation failed. The new document then
   has diagnostics and no result for the failed steps. Steps that the failure
   does not affect keep their results at the new revision, so a well-formed
   result set is absent only when there are none to keep.
5. **One publication.** Graph, document, results, diagnostics and history
   change together in one notification.
6. **History.** One committed edit is one undo step, however many commands
   it holds. A backend may reject edits with more than one command, as Enso
   does. Undo and redo
   produce a new revision and keep node IDs. With nothing to restore they
   return `unchanged`. A `StudioSession` that takes back an incomplete call
   keeps its revision, because the document did not change.
7. **Results.** `results` always matches `graph.revision`, or is absent.
   A malformed result set is absent and never throws from `read`.
8. **Late replies.** A reply for a superseded, discarded or closed request
   never changes state, and its log never appears later. The exception is a
   backend that cannot abandon Code it has started, as Enso cannot. Its
   confirmed outcome is still published after a supersede or discard, because
   the project really did change. Newer text stays as a draft, rebased onto
   the new revision. The exception covers only a confirmed outcome. A late
   **rejection** of superseded Code still shows no diagnostic or log. A run
   that commits is a confirmed outcome even if some steps failed. It is
   published with its diagnostics, which belong to the document and not to the
   newer draft. On such a backend a discard during a run
   removes only text typed since, because the run cannot be cancelled. The
   running text stays as a pending draft. If it is rejected, its reason is shown
   with it until the user discards it. A fixture sets `abandonsCode` only if
   its backend can abandon running Code.
9. **Observers.** A throwing subscriber cannot stop a commit or starve
   other subscribers.
10. **Close.** `close` is idempotent, ends notifications and releases the
    backend once. A write that it interrupts resolves with `conflict` if the
    backend abandons it, as Bike does. It resolves with `unknown` if the backend
    may still save it, as Enso may. The host that closes a session owns the change to
    `connection: "closed"`. Subscribers are not told, so other views must
    not wait for it.
11. **Affected nodes.** A `committed` edit names in `affected` the nodes that it created and
    removed, and those that its commands name and that it changed. It may name others as well,
    as Bike does for the consumers of a renamed step. The suite does not ask that each of those changed. An edit whose only command is a `create` names
    the new node first, because a call finds the card that replaces it that way. In any other edit the
    order says nothing. Undo, redo and Code leave the list empty.

## How each backend adapts

**Read-only Bike trips.** `readOnlySession(graphId, snapshot)` in the SDK projects
the snapshot's steps and bindings to a graph with no editing capabilities.
It needs no backend and gives the canvas a session in every case. It throws
on opening if a wire refers to a missing or later step. A malformed result
only leaves `results` absent.

**Bike.** `sourceSession(engine)` in the SDK wraps `WorkflowSession`, which
keeps evaluation, supersession, history and drafts.

- State comes from the engine. During a draft or pending edit, `graph` is
  the last confirmed graph, which replaces `lastConfirmedGraph`.
- Commit, preview and discovery use the existing `planGraphEdit` and
  `components` hooks, which become required.
- `StepEdit` and `Connection` planning moves into the Bike files as
  private helpers. `bike-source.ts`, `bike-connection.ts` and
  `bike-operations.ts` keep their logic and tests.
- `Step.insert`, `replacements` and `editableExpression` leave the SDK.
  Bike expresses them as `insertable`, `actions` and `setExpression`.
  `editableValue` stays because it selects the colour of number cards.

**Structured.** `structuredSession(graph)` in the SDK wraps
`StructuredGraph`, which becomes observable. The session therefore follows
edits made directly on the graph while slices 6 to 9 hold both the session
and the old `CanvasEditor`. Commits and history publish synchronously. If a
subscriber edits during a notification, the edit applies at once but is
announced after the others have heard the earlier one, and before its promise
resolves. Every subscriber therefore reads each revision once, in order.
During a notification the graph and the history position, `canUndo` and
`canRedo` stay at the revision being announced. Saving, discovery, preview,
commit and the graph returned by undo and redo already use the latest one. Labels currently inferred in
`structured-project.tsx` ("Join", "Filter") come from the document's
operation through an optional `GraphNode.label`. There is no `document`,
`results`, `source` or `consent`.

**Enso.** `src/enso-session.ts` wraps the existing transport in
`src/projects.ts`. Enso translation stays in the app.

- `connection` replaces the `onLost` callback and `Disconnected` context. It also
  becomes `lost` when the server refuses a card edit or history step as a conflict that
  this page could not see. See [slice 6](#6-cards-history-and-deletion).
- The adapter publishes `pending` after consent and size checks pass, so a
  declined prompt never shows progress.
- `results` are built from each step's embedded result, using the graph's
  single output. No protocol change is needed.
- `DraftSession` supplies `source` when the server allows editing. The
  adapter holds back its announcements until Code and document change
  together.
- `insert` discovery is answered in the adapter. The server rejects an
  unknown query with HTTP 400, which the client treats as a lost connection.
- `history()` errors become `rejected` or `conflict` results.
- The five-second status check publishes refreshed controls as new state.

## Data flow

1. The shell's File menu selects a provider. The host opens it and
   receives a `StudioSession`.
2. `Workflow` subscribes once. It projects canvas nodes from `graph`,
   joined by ID with `document.steps` for expressions and with `results`
   for previews. One function does this for every project.
3. A control builds a `GraphEdit` against the revision it was opened on.
   It awaits `preview` where it needs an explanation, then `commit`.
4. The session publishes `pending` if it has to wait, then the confirmed
   state. Cards, wires, Code, Inspector and history render from it.
5. A wire gesture makes one `targets` query when dragging starts. Inputs
   can be hit immediately and show whether they are eligible once the
   query returns. A drop before then opens the connection menu with its
   existing "Checking connections…" message, and the menu takes over the
   outstanding query. The query is cancelled when the revision changes, when
   the gesture ends without a drop, or when that menu closes. If it fails during the
   drag, the drag ends and the menu gives the reason.

A card's appearance depends on data. A node with an expression shows it. A
project with execution shows results. A node without an expression shows
its inputs as port buttons, because there is no code to show them in. That
is how Structured cards keep their current look on the shared card.

## Failure handling

| Failure                        | Behaviour                                                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stale menu, form or gesture    | `conflict`. "Workflow changed. Start the edit again." Entered text is kept.                                                                                                                   |
| Rejected edit                  | The message appears on the control. The value stays for correction. An unchanged argument retries only if `restored` is set. An unchanged name or expression retries on Enter, never on blur. |
| A committed edit failed to run | The new document stays. The card and Inspector show the step's diagnostic in place of its result, and other steps keep theirs. Undo removes both. No current backend does this.               |
| Evaluation fails on Bike       | The previous document returns at the next revision, with a log entry.                                                                                                                         |
| Discovery not ready            | `unavailable` with `retryable` keeps today's retry timing.                                                                                                                                    |
| Discovery gets no answer       | `discover` rejects and the menu offers a retry. The session stays open unless the backend publishes `lost`.                                                                                   |
| Reply to an edit lost          | `unknown`: the reopen message and "Your change may have been saved." The card keeps its value. Reopening shows what happened.                                                                 |
| Conflict only the server sees  | The edit or history step is `rejected` with the reopen message, because nothing was saved. The state becomes `lost`.                                                                          |
| Connection lost                | State becomes `lost`. Results are marked stale, edits are blocked, and drafts and incomplete calls stay readable. The reopen message is unchanged.                                            |
| Project cannot open            | The host shows the provider's message and **Retry**. Enso also shows its last saved Code.                                                                                                     |
| Invalid Code                   | The draft becomes `invalid` with a diagnostic. Escape restores confirmed text.                                                                                                                |
| Project changed under a draft  | The draft becomes `conflict`. It is never submitted. A discard clears it where the backend has the newer document.                                                                            |
| Consent declined               | `rejected` with "Execution cancelled." Nothing is sent, and the text stays in its field.                                                                                                      |
| Storage changed or unavailable | The existing warnings and compare-before-write under a browser lock remain. A saved copy that is found later is only replaced once the dialog has named it.                                   |
| Leaving with unsaved work      | One guard covers drafts, incomplete calls, open forms, pending writes and unsaved files.                                                                                                      |

## Visible differences

"No regression" and "one behaviour everywhere" conflict where projects
behave differently today, sometimes with a test on each side. The approved
result for each is below. Everything not listed stays as it is.

| #   | Today                                                                                                     | Approved for all projects                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | After adding a card, Bike focuses **Add source**. Structured and Enso focus the new card.                 | Focus the new card.                                                                                                                                |
| 2   | Bike's card menu has **Remove**, which opens a dialog with a replacement list. Structured has **Bypass**. | **Bypass** in the card menu, with no dialog. Bike only ever offered one replacement. If bypass is impossible, the entry is disabled with a reason. |
| 3   | The wire **+** is "Insert filter between A and B" on Bike and "Insert before B" on Structured.            | "Insert between A and B". It opens the component browser. The card menu keeps "Insert before B".                                                   |
| 4   | Structured's card menu is a dialog. Bike and Enso use a popover.                                          | The popover. The menu on an input port button stays a dialog, because it lists connections and components.                                         |
| 5   | Dragging highlights eligible inputs on Bike and Structured. Enso checks only after the drop.              | Highlight on all three. Enso makes one query per drag.                                                                                             |
| 6   | Results are marked stale while an edit runs on Bike, but not for Enso card edits or undo.                 | Mark them stale on all.                                                                                                                            |
| 7   | Live status sits in the header on Bike and in the drawer on Enso.                                         | The drawer, always visible when Code can be edited.                                                                                                |
| 8   | During a Code draft the Inspector shows results on Bike and hides them on Enso.                           | Show the last confirmed results, labelled stale.                                                                                                   |
| 9   | Structured has no Inspector.                                                                              | It has one, showing the card's type and inputs, and stating that the project has no results. Code and Logs stay hidden.                            |
| 10  | Enso waits for text composition (IME input) to finish before submitting Code. Bike does not.              | Wait on both.                                                                                                                                      |
| 11  | Changed name and expression text commits on Enter and on blur on Bike and Structured. Enso needs Enter.   | Commit on Enter and on blur.                                                                                                                       |
| 12  | Names and expressions dim whenever they cannot be edited. Bike shows most of them as plain text.          | Full strength while the canvas accepts no edits. They dim only while another field is open.                                                        |
| 13  | Switching window or tab commits an open field: arguments on all, names on Bike and Structured.            | Commit nothing. The field stays open and commits on Enter or when it is left in Studio.                                                            |
| 14  | Bike starts with Code open. Every other project starts with it closed.                                    | Start with Code closed. The owner approved this on 25 December 2026, after slice 10 built it.                                                      |
| 15  | Choosing another project while something runs closes the File menu and does nothing else.                 | A short message says why, and screen readers announce it: "A change is still running. Switch projects once it has finished."                       |

Row 11 in detail:

- Unchanged text sends nothing on blur.
- A rejected value is not resubmitted on blur. Editing it or pressing Enter
  tries again.
- If the user has not yet agreed to run code, a blur asks for consent in the
  same way as an argument edit. Declining sends nothing and keeps the text.

Slice 6 delivered it, and rows 12 and 13, which the owner approved on 24 December 2026 after
trying it. An empty field is refused by the browser, which explains it and
returns the focus once. After that the user can leave it like any refused value.

Row 12 in detail: the button stays disabled, on every project. As long as no field is open,
it keeps its full strength while an argument edit, a wire edit or a history step runs, while
Code is a draft or broken, while a file loads or a dialog applies an edit, and after the
connection is lost. On Enso this means that cards no longer fade in those states. The stale
marking and, for a lost connection, the banner carry that information instead.

While a name, an expression or a condition is open for editing, the
others fade as before, and they stay faded until it closes. For a name or expression that
includes the time when its own edit runs, after a refusal, and a connection that is lost
meanwhile. Otherwise they would brighten and fade again with every edit. A condition closes
before its edit is sent, so they are at full strength by then.

Row 13 in detail: it holds for names, expressions and arguments, and for the name of a call
that waits for its input. The browser gives the field its focus back with the window. On
Enso a window switch can therefore neither run code nor open the consent prompt.
The rule relies on `document.hasFocus()` being false when the browser tells the field that it
lost the focus. Unit tests check it with that answer supplied, so it needs the manual check in
each supported browser. If a browser still reports the focus, the field commits as before.

Slice 6 also changed what the user sees in ways that this table does not list. Its
[decisions](#6-cards-history-and-deletion) describe them: a conflict that only Enso's
server can see asks the user to reopen the project, an unknown outcome says that the change
may have been saved, a refused name or expression no longer calls the user back, and card
controls are disabled in more states. Bike also switches to another project from a refused
name without asking, until [slice 10](#10-one-host).

Slice 7 also changed what the user sees beyond rows 1 and 5. Its
[decisions](#7-pickers-and-wires) give the reasons.

- A refused new card takes the focus if nothing else has it. The owner approved this on 24
  December 2026.
- An output that already feeds a call which is not confirmed shows a plain dot for that wire,
  as on Enso. On Bike and Structured it was a "Move … connection" button that led to a failing
  query, because the backend does not know the call yet.
- Bike and Structured cannot be left while a wire is being committed.
- If the graph moves on during a drag, its line disappears. Before, the line stayed and the
  drop did nothing.
- If the query of a drag fails, the drag ends and the menu gives the reason, on Enso too.
- On Enso the focus returns to the output after connecting it, as on Bike and Structured.
- On Enso the picker of an output keeps the focus on **Connect to an input…** when its
  components arrive. Before, it moved to search.
- After a refused connection the focus goes to the first choice in the menu, or to **Cancel**
  if there is none. Before, nothing had it in Chrome, on any project, because the choice is
  disabled while its edit runs. Other browsers have not been checked. Slice 8 returns to the
  refused choice first.

Slice 8 delivered rows 2, 3 and 4. It also built two decisions that the owner made on 24
December 2026:

- While a name or an expression is open, every **+** is disabled on every project: **Add
  source**, the one on an output and the one on a wire. Its title and a text for screen readers
  say "Press Enter or Escape in the open field first." On Bike the picker used to open and say
  so there. An open condition already disabled them, and now also says why: "Apply or cancel the
  open condition first."
- A picker without **Connect to an input…** starts in search, on every project, also while its
  components load. Enter does nothing until they arrive, and text that was typed early stays.

It changed more than the table lists. The [decisions](#8-card-and-input-menus) give the reasons.

- Every card offers **Bypass**, with the reason if it is impossible. Before, Bike had no
  **Remove** on numbers and sums, and Structured offered **Bypass** only on a filter.
- Bike's card menu also offers **Delete**, and Structured's **Insert before**.
- A step that was inserted takes the focus. Before, Bike went to the card after it and Structured
  stayed at the **+**.
- After a bypass on Bike the focus goes to **Add source**, as on Structured and after a deletion.
  Before, it went to the card that took over.
- An entry that would change nothing says "Already connected." Before, it was disabled without a
  reason.
- Inserting from an input's menu opens the component browser beside that input. Before, the list
  replaced the menu in the middle of the page.
- On Bike the icon of a card stays a button, disabled at full strength, while no edit is
  possible. Before, the button turned into a plain icon, and the name beside it moved.
- The project cannot be left, and Code cannot be changed, while an edit from a menu or a deletion
  runs. Slice 7 did this for wires. Before, a dialog covered the page while Bike's insert and
  remove ran, and nothing prevented either during a deletion.
- If a menu is closed while its edit runs and the edit is refused, the canvas gives the reason.
- The reason for a refused connection goes when its menu closes. Before, it stayed beside the
  output's **+**. The same reason twice is announced twice.

Slice 9 delivered rows 7, 8 and 10. The drawer has one set of texts on every project, so
some of them are new to one. It changed more than the table lists. The
[decisions](#9-code-results-and-inspector) give the reasons.

- The status is always in the drawer when Code can be edited, also before the user has agreed to
  run code on Enso ("Live editing paused"). The green dot moved there from Bike's header, so Enso
  has it too.
- Bike says "Updating…" where it said "Evaluating", and Enso says it during a card edit or
  history step as well. Before, Enso kept saying "Live".
- The Inspector marks its result "· Stale" whenever the cards do: also during a card edit or
  history step and after a lost connection. Before, Enso hid the result once the connection was
  lost.
- A Code conflict that only Enso's server could see says "Project changed. Copy your draft before
  pressing Esc.", as other conflicts do. Before, it said "Stale results · Esc to restore". Once
  the draft is gone the status is "Project changed", with the reason and its remedy below, and
  leaving the project does not ask about unsaved Code any more.
- A conflict whose draft is the same as the newer document says "Project changed · Esc to
  continue". Before, it asked the user to copy a draft that the project already had. Nothing in the
  app leads there today, because Code cannot be typed in while another edit runs.
- On Bike, **Show in Code** stays in the menu of a card while an edit runs, as on Enso. The menu
  says "Nothing can be edited right now." until its other entries can be asked for.
- On Bike the cards keep the last confirmed document while the user answers the question about
  reused names. Before, they already showed the new one.
- A completion in Code that would not go to the end of the text is not offered. Before, choosing
  it did nothing.
- After a refusal that the canvas shows, the focus returns to the card if nothing else has it. The
  refusal goes when any later edit succeeds.
- A step whose picker was forced shut does not take the focus from where the user went.
- An input of Structured has no **+** once the document has used up its node IDs or revisions.

Slice 10 delivered row 9. It also built one question for leaving any project, which the reviews
of slices 6 to 9 had left to it. The [decisions](#10-one-host) give the reasons.

- Leaving asks once on every project if a card edit or Code is unfinished: a refused name or
  value, an open field, an open condition, text that was not submitted, an incomplete call or a
  Code draft. Before, Bike asked only about its cards and Structured did not ask about a name or an
  expression.
- Agreeing discards that work. On Bike, unfinished cards, a refused name and a Code draft used to
  be there on return.
- If both a card and Code are unfinished, the question names both. Before, it named only the card.
- Agreeing also drops calls that Redo could still return, such as one that was undone before. The
  question names only what is unfinished. The owner approved this on 25 December 2026.
- Bike cannot be left while Code is being evaluated, or while the edit of a name or an expression
  runs, as on Enso. That takes some milliseconds.
- On Bike the browser also warns before a reload about Code that has not run yet, as while text is
  being composed. It already warned about Code that was refused and about an open field.
- After agreeing on Bike, folded cards are open again on return.
- Structured keeps what the user had revealed or opened on its cards when they switch away and
  back, as Bike does. Redo can then also bring back a call that was undone before leaving.
- On Bike, Code is closed at the start and after another project has replaced it (row 14). It
  then stays as the user leaves it.
- After a file has replaced a Structured graph, the focus goes to **File** if nothing else has it.
  Before, it went to **Add source**.

Slice 11 delivered row 15 and moved Structured onto the shared project bar. It changed more than
the table lists. The [decisions](#11-one-project-bar) give the reasons.

On Structured:

- **Open Project** opens the shared dialog, where the user chooses the file and then **Open
  workflow**. Before, the browser asked for the file at once, and a question with **Replace graph**
  followed. The reason for a file that is refused is in the dialog. The focus is on **Cancel** once
  the file has been read, as it was in the old question.
- **Export project** opens the shared dialog with **Download project**. Before, it downloaded at
  once. It now also waits for an open name to be finished, as on Bike.
- **Open Project** comes before **Export project** in the menu, and is no longer disabled while a
  card edit is unfinished. The dialog says what to finish first.
- The warnings about saving and about a graph that cannot be read have the words of the shared bar
  and host. They stay above the canvas.
- The text that cannot be read can be downloaded as it is.
- After a file with an empty graph, the focus is on **Add source**, as on Bike.

On Bike:

- **Open Project** and **New Project** wait for a refused value to be corrected or given up. Before,
  opening a project dropped it without a word.
- If the browser's storage cannot be read, Studio says so at once and not only after the first edit.
- Once a file has been read, the focus is on **Cancel** if nothing else has it. Before, nothing had
  it in Chrome, because the picker is disabled meanwhile.
- An empty text in the browser's storage counts as a project that cannot be read. Studio never
  writes one.
- Opening a file says that it clears the undo history.
- After a project has been replaced, the focus goes to **File** if nothing else has it. Before,
  nothing had it.
- The warnings about saving are above the canvas, like every other message of the host. Before, they
  lay over it, and a narrow window cut them off.

On every project:

- If the storage could not be read at first and turns out to hold a project, the warning says to
  reload, which opens it, or to export the changes and open that file, which replaces it. The
  dialogs say so too and offer the saved text as a download. Before, Bike could not save anything
  until a reload, and Structured only said that opening a file would overwrite the copy.
- The warning about storage says that the next edit is saved once it returns.
- A file that is not UTF-8 text, or that the browser cannot read, is refused in words for the user.
  Before, Bike showed what the browser said. Structured replaced what it could not decode.
- A file that is too large says that the project is unchanged. Before, only Structured did.
- If a change runs, the dialogs say so and go on once it has finished.
- "Without reconnecting data" is only said of a stored project that lacks its data.
- An input whose source the backend does not list is marked as missing, like one without a source,
  and has no dot for a wire. Before, only its text said so. No project in the app leads there today.

## Reused components

`Shell`, File and Edit menus, `Workflow`, `WorkflowCanvas`, `Graph` and
`streamLayout`, `StepView`, `StepEdit`, `CardArguments` and
`ArgumentWidget`, `AddStep`, `ComponentBrowser`, `Outputs`, `Ports`,
`SourceEditor`, `DataTable`, the Inspector, `ProjectBar` and `ImportTable`.
In the SDK: `GraphEdit`, `discoverGraph`, `DiscoveryCursor`, `CallSession`,
`DraftSession`, `WorkflowSession`, `StructuredGraph`, `projectResults` and
`resultFor`.

Removed because the shared version replaces them: `StructuredProject` and
its dialog, `StreamAction`'s form, the `Reconnect` form in `graph.tsx`
(argument widgets already replaced it), `CanvasEditor`, `RemotePicker`,
`CallAdapter`, and the `AsyncComponents`, `Disconnected`,
`StructuredExample`, `EditableExample` and `StatusSlot` contexts.

## Shared gaps

Extended once for every backend here: a subscription for Structured, node
actions, input sources, insertable inputs, the restored revision, and a
session for read-only projects.

Left out of this feature with the owner's approval, as the widgets spec
requires:

- Enso cannot delete, insert, bypass or move. The server does not
  implement these commands. Once it does, only the Enso adapter changes.
  Tracked in #81.
- Bike cannot move a filter. Its grammar allows one filter on one table.
- Structured has no expressions or Code by design.

## Testing

**Contract suite (Vitest).** Two functions are exported from
`@analytics-studio/sdk/session-contract`. `readingContract` takes a function
that opens a session. `editingContract` takes one that opens a fixture: the
session, edits that should succeed or be refused, and an optional
multi-command batch. Either may be asynchronous. Together they check every
contract rule. A fixture can also pause a write, lose its reply and count
releases, which enables the rules for waiting writes, unknown outcomes, late
replies and closing. Structured, Bike and Enso also run it wrapped in
`createStudioSession`. Rules whose hook is missing are reported as skipped. Each fixture declares whether
a failed evaluation `rejects` or `commits` (rule 4), which selects the matching
tests. The suite can only check that declaration when the fixture can pause a
write. Every current backend declares `rejects`. The `commits` form is proven
by a small in-memory backend in the suite's own tests
(`sdk/src/session-contract.test.ts`). The suite runs against all
adapters: Bike with its real parser and planner but no DuckDB
(`src/test/bike-fixture.ts`), and Enso through the real transport code with
a stubbed `fetch`. `bike-controls.test.ts` keeps its own older setup until
slice 6 merges the two.

**Interaction suite (Playwright).** `e2e/session.spec.ts` runs one list of
interactions against each project, opened through the normal File menu.

1. Add a source from the canvas, by pointer and by keyboard.
2. Add a component from an output **+**, and by dropping on blank canvas.
3. Start a call with a missing input, fill it, and undo it in one step.
4. Edit an argument with Enter and with blur. Restore it with Escape.
5. Submit a rejected value, see it kept when leaving the field, correct it.
6. Add and remove an optional argument.
7. Connect an output by dragging and by keyboard. See a refusal explained.
8. Swap two connected inputs and undo both together.
9. Rename a card with Enter and with blur. Reject a duplicate name.
10. Undo and redo, checking cards and wires each time.
11. Delete a card, see the missing input, undo.
12. Insert on a wire, and bypass.
13. Break Code, see stale results, restore with Escape.
14. Open the Inspector on a card.
15. Leave a Code draft, a refused name and a refused value: cancel, then accept. Return and
    see that nothing is left of it.
16. Switch project and back. The undo history stays with its project, and a read-only
    project offers none. On Enso the project has closed.
17. Save, export, and open a file only once the user agrees.
18. Try to leave while a change runs, and see why not.
19. Leave a changed argument by Tab, by Shift+Tab and by clicking another field. The focus is
    there once the edit has ended.

A project skips an interaction only when its capability is absent or its
components cannot represent it. Each skip is listed in the suite with a
reason, and the suite fails if a listed skip becomes possible. Current
capability skips are 11, 12 and 17 on Enso, and 13 on Structured. Bike and
Structured have no component that starts with a required input missing, so
3 runs only on Enso. Bike has no optional argument, so 6 skips there. No edit
on Structured takes time, so 18 skips there.

**Enso in CI.** CI has no engine, and the normal build omits the Enso menu
entry. A build-time variable, `STUDIO_ENSO_CLIENT=1`, includes the entry
without the server plugin. A second Playwright project builds with it into
a separate directory and answers `/api/studio` with `page.route`. The test
double lives in test code only, is never imported by the app, and reuses
the server's routes, discovery and wire planner. The ordinary build is
unchanged. A test asserts that it still has no Enso entry.

**Real Enso.** A double can drift from the server, so slices that touch Enso
also need a local run against a real engine, recorded in their PRs. Slice 3
comes before the interaction suite and follows its own
[merge gate](#3-enso-adapter-and-test-double). From slice 4 the interaction
suite also runs against the real engine when `ENSO_BIN`, `ENSO_IDE_ROOT` and
`STUDIO_ENSO_EDIT` are set. Slices 5 to 12 need that run and the existing
live scenarios. [Local Enso projects](../../enso-local.md) gives the command.

Existing browser tests stay. A test changes only where the table of visible
differences says so, and the PR names it.

## Slices

Each slice is one PR that passes `pnpm verify` and `pnpm e2e`. Slices 1 to 3
add code without changing the UI. During slices 6 to 9 the hosts pass both
the session and the old props. No slice may add a new property test.

### 1. Contract, read-only and Structured adapters

Types for `SessionCore` and what it returns, `canEdit`, `readOnlySession`,
`structuredSession`, `GraphNode.label`, contract suite. The remaining types
arrive with their first implementation: `restored` in slice 2, `StudioSession`
and `CallActions` in 5, `StepDiagnostic` in 2, new discovery contexts and `insertable` in 8, and
`SessionFiles` in 10. The suite checks waiting writes, late replies and
backend release from slice 2, the first backend that waits or holds a resource.

- [ ] The suite passes for Structured, and its read rules for read-only.
- [ ] A Structured commit publishes once, before `commit` returns. One made by a
      subscriber during a notification publishes before its promise resolves.
- [ ] No file under `src/` changes behaviour.

### 2. Bike adapter

Depends on 1. `sourceSession`, `restored`, `capabilities` on the engine's
adapter, Code drafts.

- [ ] The suite passes for Bike, including late replies and failed edits.
- [ ] A failed edit reports the restored revision. A discard or later edit
      during evaluation gives `conflict` instead.
- [ ] Ambiguous renames return `confirm` and commit only when confirmed.

Bike and read-only sessions share `stepGraph`, which projects steps to a
graph. Bike supplies only its literals, argument cards and history.

`SourceDrafts.complete` moves to slice 9. Its logic lives in `SourceEditor`,
so it should move into the adapter when the editor starts using it rather
than exist twice.

Until slice 9 the editor can still write to the engine directly. The session
shows Code that the engine evaluated on its own as an editable draft, which
can be submitted or discarded.

Known limits, unchanged for now:

- Submitting the same text again while its first run is outstanding, after
  typing something else in between, answers `superseded` to the newest call.
  The first call then commits that text, and its `confirmRenames` decides
  whether reused names need confirming. The editor does not do this since slice 9. It
  waits for the first answer before it submits the same text again.
- `confirmRenames` approved whatever mapping the submitted text had, not the one
  that the user was shown. Slice 9 fixed it: the confirming call names the mapping.
- A revision is announced once per backend change. If a subscriber of a
  Bike session itself commits during a notification, subscribers after it hear
  the newest state twice. `notifySubscribers` already behaved this way.
  Structured does not have this limit.

### 3. Enso adapter and test double

Depends on 1.

- [ ] The suite passes over the stubbed transport.
- [ ] Every existing test in `projects.test.ts` still passes.
- [ ] Recorded requests are identical to those sent before the change, except
      where the adapter already knows the answer: an edit known to be stale,
      insert discovery, undo or redo with nothing to restore, any write
      while another write is pending or a Code draft exists, and, since slice 5,
      an edit whose preview is refused or unchanged.
- [ ] Declined consent and oversized edits send nothing and never pend.

An Enso `create` needs a discovery without `search` for the same producer at the
same revision first. The client's preview looks the method up in that menu and
refuses one that it does not find with "Choose an available method." A search
alone does not fill the menu.

Decisions, approved with this spec:

- **Newer text is rebased** when the outcome of superseded Code lands. This
  is what `DraftSession` does today. Marking it as `conflict` would stop
  live editing whenever the user types while Enso runs. Bike marks a conflict
  only when something other than Code changed the document, and so does Enso.
- **A discard cannot cancel a run**, as the
  [live Code spec](2026-12-21-live-enso-code-design.md) requires. It removes
  text typed since the run started.
- **`authorized` is part of the state.** It changes what the user sees, so
  subscribers must hear about it. `consent` keeps only `authorize()`, which
  leaves one source for the answer.

The shared suite now covers the draft half of rule 2, and both late outcomes
for backends that cannot abandon Code.

The request test compares the adapter with the same client at this commit.
That the client itself still sends what it did before rests on
`projects.test.ts` and the small diff to `src/projects.ts`.

A conflict that the server reports for Code is final in this adapter. Its
project has moved on and this page cannot fetch the new version, so every later
edit would conflict too. The draft stays as `conflict` with "Reopen the
project" even after a discard, as `DraftSession` does today. One tab owns a
project, so this is not expected to happen. Conflicts caused by an edit in the
same page still clear on discard.

This is a limit of the current Enso adapter and not a contract rule. A backend
that can supply the newer document may clear such a conflict on discard. The
contract therefore does not distinguish the two kinds.

A failed `discover` follows the client. If the request fails on the way, the
query rejects, the session stays open and the next query is answered. If the
server answers with an error, the client ends the session and the adapter
publishes `lost` first.

An edit can carry a selected file. The adapter shows it as pending from the
moment consent is given, before the file is read, so no second write can start
in between. The message for a lost connection names the project that was opened,
because there is now a blank Enso project beside Enso tables.

The test double (`src/test/enso-double.ts`) uses the server's own code for
routing, request limits, ownership, `plan`, discovery and argument literals, and
the module that Enso tables opens with. Everything else is its own:

- Evaluation is simulated on a source with one binding per line, alone or in a
  main block. Since slice 4 it can apply every command that the server accepts,
  and evaluates `Table.new`, `take`, `drop`, `row_count` and `zip`. A swap must
  stay within one card.
- The busy flag, history stacks, reply shapes, history conflicts, status refresh
  and the loop that attaches arguments and compatible sources to cards are a hand
  copy of `openProject` in `server/enso/project.mjs`. They can drift from it
  without a test failing.
- Since slice 5 a query for live argument choices goes through the server's own
  `controlQueries`. Only the engine's answer is simulated: none, unless a test
  offers some. A test that refreshes the suggestions gets a new control version.
- It rejects an edit that carries a file, after the server's own code has read
  the upload. It opens the blank project with the same sample.
- It offers those five methods and two more to browse, with hand copies of their
  real signatures and groups. The copies leave out options that the real methods
  have, and can drift from the libraries without a test failing. Like the engine
  it ranks some, so the picker opens on **Suggested**.
- It does not simulate a rollback that fails and ends the session (HTTP 503).
- It answers Code that is identical to the current text with `unchanged`.
  Reading the server suggests that it never does, because it gives submitted
  Code new expression identities and so always sees a different module. No run
  has proven this. The engine test submits text that differs.
- Its logs are always empty, as the server's are. Log assertions therefore
  prove nothing for Enso.

Known limit: for a few microtasks between a Code run landing and its draft
settling, a `change()` made in a promise continuation announces the newer text
as `conflict` at the old revision, and then corrects it to `editing`. Typing
arrives as its own task, so it cannot fall into that gap.

An acknowledgement that is lost on the way is reported as `unknown` and the
connection as `lost`, because the server may have saved the edit. Slice 3 reported
it as `rejected`. [Slice 5](#5-incomplete-calls-in-the-session) told the two apart.

Losing the connection is announced once during a card edit or history step.
During a Code run it is announced twice: first `lost` with the draft
`editing`, then `lost` with the draft `invalid` and its reason.

**Merge gate.** This slice does not merge until these have been exercised
against a real engine. Nothing in the app uses the adapter yet, so opening
Enso tables in Studio does not test it. There are three kinds of run. Ticked
items were proven on 24 December 2026 with engine 2026.1.1-dev on Windows.

_The adapter._ `src/enso-engine.test.ts` opens a project through
`openEnsoSession`, the real client and the real server. It runs whenever
`ENSO_BIN` and `ENSO_IDE_ROOT` are set, so `pnpm test` starts an engine too
when they are exported. Without them it reports a skip. It enables editing and
accepts consent itself, without `STUDIO_ENSO_EDIT`. Only its own fixed
expressions run, on a disposable project. Studio opens no HTTP port. The engine
itself listens on loopback ports for its RPC and Ydoc connections while the test
runs. The test retries discovery for up to 60 seconds whatever the reason for
the failure, so a defect that clears itself within that time would go unseen.

- [x] `create`, `configure` and `setInput` from real suggestions, checked by
      the row counts they produce. No other test sends these through the
      adapter.
- [x] `results` present for every card after every card edit.
- [x] Undo and redo restore the values.
- [x] An edit that Enso cannot evaluate, and one that runs but cannot be
      previewed. Both keep the revision and values and give their own reason.
- [x] Code that changes only whitespace is `committed` at the next revision.

The server runs inside Vitest there, with `window` and `fetch` replaced. That
worked with this engine. If a later version fails while loading the Enso
tooling, suspect this arrangement before the adapter. Externalise
`server/enso` and the IDE checkout in the Vitest config, or run the server in
its own process.

_The existing UI_, which proves the client and server but not the adapter:

- [x] `e2e/enso.spec.ts` with `STUDIO_ENSO_EDIT` unset, for the restricted
      preview.
- [x] The same file with `STUDIO_ENSO_EDIT=1`, for the live editing scenarios.
      This opens the endpoint that runs any Enso code. The owner authorised it
      for that run.

_By hand._ Each needs timing or a fault that the test does not create. The
recipes extend `src/enso-engine.test.ts`. Edits in them must use literals or
method calls. The server refuses an operator expression such as
`trips.row_count + 7` before it reaches the engine, so it tests nothing here.

- [x] A rollback that fails, which ends the session as a lost connection.
      Start an edit that Enso cannot evaluate, without awaiting it. End the
      `enso` process that the test started once the server has sent the
      reversing edit. The edit is `rejected` and `connection` becomes `lost`.
      Ending the engine earlier, during the evaluation, skips the rollback.
- [x] Status checks during a run longer than five seconds. Suspend that
      process for about eight seconds during an edit, then resume it. The
      session stays `pending` and `open`, and the edit commits.
- [x] A second write while one runs. Start one edit and call `commit` again.
      The second returns `conflict` and sends nothing. Separately, keep the
      headers of a request in the `fetch` stub and send a second `/commit` with
      them. The server answers "An edit is in progress."
- [x] Closing during a run, then reopening. Start an edit, close the session
      and call `openEnsoSession` again without reloading the modules. It
      opens the last source that the server saved.

Evidence from 24 December 2026, on 24ae47c after merging `main`, with engine
2026.1.1-dev on Windows:

| Check                                                     | Result                   |
| --------------------------------------------------------- | ------------------------ |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed                 |
| `pnpm test:server`                                        | 318 passed, none skipped |
| `e2e/enso.spec.ts` with `STUDIO_ENSO_EDIT` unset          | 1 passed                 |
| `e2e/enso.spec.ts` with `STUDIO_ENSO_EDIT=1`              | 6 passed                 |
| The four cases by hand, as eight variants run three times | 24 of 24 matched         |

### 4. Interaction suite on today's UI

Depends on 3. Adds the CI build and the suite before the canvas changes.

Skips and known differences are lists at the top of `e2e/session.spec.ts`. The
suite checks today's behaviour of each listed difference and that the approved
one does not hold yet, so the slice that changes it has to remove the entry. Slice 10
removed the last three, so the list is empty.

What today's UI showed that the list of interactions did not say:

- Bike undoes by restoring an earlier result without running anything, so row 6
  has nothing to mark there. The suite checks undo only on Enso.
- No interaction covered row 10. Slice 9 added that check to interaction 13. It composes
  text through the browser, so it needs Chromium. Slice 6 added the expression half of row
  11 to interaction 9.
- Interaction 15 left only a rejected value on a card, because that asked before
  switching on every project. Other unsaved work did not. [Slice 10](#10-one-host) made it
  ask about all of it.
- On Enso the picker opens before its components arrive, and then moves the focus
  to search. An Enter meant for **Connect to an input…** could add a component
  instead. Slice 7 keeps the focus where the user has it.
- The double offers no live argument choices in the browser and stores no files, so
  the card controls for those stay covered by `e2e/enso.spec.ts` alone.

All of it runs in the existing CI job. Measured locally with the two workers that
CI uses, `pnpm e2e` went from 72 and 70 seconds to 107, for 47 more tests
and a second build. The whole job took under three minutes in CI before this, so
it stays well within its 15-minute limit.

- [ ] All three projects run in CI through the File menu.
- [ ] Each failing interaction is recorded as a known difference that maps
      to a row in the table above or to a later slice.
- [ ] The ordinary build has no Enso entry.

Real engine, 24 December 2026, 2026.1.1-dev on Windows, with the editing switch
that the owner authorised:

| Command                                                   | Result                             |
| --------------------------------------------------------- | ---------------------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 13 passed, 2 listed skips, 3.5 min |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped, 4.2 min       |

The skipped test covers the restricted preview, which needs the switch unset.

The first run of the suite failed twelve interactions. The double had shown every
component at once, while the engine's picker opens on **Suggested**, so the suite
has to search as a user does. The test that waited for one then timed out before
it closed its project, and the server refused every later one. Projects are now
closed in a fixture that also runs after a timeout.

### 5. Incomplete calls in the session

Depends on 2 and 3. `createStudioSession`, `CallActions`, thin `useCalls`.

- [ ] Refresh, retry, resume and undo order are tested without React.
- [ ] `local` and `immediate` are gone from `calls.ts`.
- [ ] Existing card and argument tests pass with their assertions unchanged.
- [ ] A chosen file, its placeholder and live choices reach the session through
      `CallActions`.
- [ ] A lost acknowledgement is not reported as a rejection.

`main` has gained live argument choices since this spec was written: `controls`,
`automaticControls`, `controlUpdates` and `argumentForm` on `GraphDiscovery`.
`SessionCore` does not carry them yet. Decide here how it should, because cards
use them through the client today and must keep them.

`main` also gained parts of incomplete calls that this slice must cover:

- `CallDraft.attachment` holds a file chosen for an argument, and the argument's
  value is a placeholder (`selectedFile`) until the server stores a copy.
  `CallActions.change(id, argument, value: string)` cannot carry a file, so it
  needs another parameter or its own action.
- `CallDraft.liveChoices` records which values came from a live list, so that a
  new card can say when a saved choice is no longer offered. It has to survive
  until the committed card replaces the draft.

Make the contract distinguish a confirmed rejection from an outcome that is
unknown until the project is reopened. Before this slice a write on Enso whose
acknowledgement was lost was reported as `rejected`, although the server may have
saved it. An edit interrupted by `close` returned `conflict` even when the server
saved it.

Decisions made in this slice:

- **Undo and redo leave `affected` empty.** Nothing uses it, and no backend knows
  it: Enso's server sends an empty list. A caller that needs it can compare the graph
  before and after. Taking back an incomplete call answers `committed` at the
  current revision, because the document did not change.
- **Sessions have no hook for subscriber errors.** A failing subscriber is isolated
  by rule 9. A host that wants to report one can catch it in its own listener.
  `WorkflowSession` keeps the optional callback it has.
- **`change` accepts the file as the value.** The SDK sets the `selectedFile`
  placeholder and the attachment itself, so a file without its placeholder, or the
  reverse, cannot be sent. `{ live: true }` marks a value from a live list.
  `CallState.created` keeps those choices for the node that replaced the call.
- **`start` takes a `CallChoice` for now.** Pickers hold that today, with the
  producer as a node ID. Slice 7 narrows it to a descriptor with `producer`.
- **`hold` is part of `CallActions`.** A queued call must not run while the user
  builds a condition, has a form open or connects a wire. Only the UI knows that.
  Each hold ends on its own, so that two views of a session cannot release each
  other's. A complete `start` or `change` still runs at once.
- **A value that an argument does not offer is explained on its card.** `change`
  resolves, as rule 3 requires. Before this slice it threw in the event handler and
  the user saw nothing. The controls only offer valid values, so this needs a menu
  that went out of date between two renders.
- **A stale waiting call can recover on every project.** If its function returns at a
  later revision, the call is refreshed and keeps its values. It runs only if it was
  already queued. Enso behaved this way before. Bike and Structured kept such a call
  stale until it was discarded, for no reason that a user could see. Nothing reaches
  this there today except a refused new card whose function then disappears. The same
  holds for a waiting call whose producer is removed and then restored, as by a delete
  and its undo.
- **A consent prompt can open a moment earlier.** A queued call now runs as soon as its
  refresh lands, and not after the canvas has drawn it. The prompt can therefore
  appear before the refreshed card. It is the same for every project that asks for
  consent, so the suite does not list it as a difference.
- **Live choices are two members of the session and one of its state.**
  `controls` and `argumentForm` keep their signatures from `GraphDiscovery`.
  `controlUpdates` becomes `state.controlVersion`, so there is still one way to hear
  about a change. `automaticControls` is not carried, because `state.authorized`
  already answers it: ask unprompted unless it is false. Resolving and encoding stay
  in the adapter. A new version can be announced just after the graph it belongs to.
- **A lost reply is a status, not a flag on `rejected`.** A caller that checks for
  `rejected` must not mistake one for the other. Any failure after Enso's request was
  sent counts, including an error reply that ends the session. That can call a
  refused edit `unknown`, but never the reverse.
- **An interrupted write is `unknown` too** where the backend may still save it. A
  contract fixture that supplies `lose` declares such a backend.
- **Calls commit without a preview**, so that a local backend applies them in the
  same event. Rule 2 therefore requires a commit to refuse what its preview refuses.
  The Enso adapter now does so before it sends anything or asks for consent.
- **Waiting calls refresh only while `canEdit` is true**, because Bike answers
  discovery with `conflict` until then.

The canvas did not receive a session until slice 6. In this slice `useCalls` gave the
same SDK class its props through `canvas-backend.ts`, and history and live choices still
used the old props. The SDK exported `IncompleteCalls` and `CallBackend` for that file
and for its own tests. Slice 6 deleted the file and withdrew both exports.

Real engine, 24 December 2026, 2026.1.1-dev on Windows, on the final code of this
slice after its first review. The Playwright runs had the editing switch that the
owner authorised. `src/enso-engine.test.ts` now also starts a call through
`createStudioSession`, fills its missing input, undoes it and asks the engine for
live choices.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 13 passed, 2 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

### 6. Cards, history and deletion

Depends on 4 and 5. `WorkflowCanvas`, `StepView` and `StepEdit` read the
session. Lost connections come from state.

- [ ] Rename, expression, undo, redo and delete use one path.
- [ ] `canvas-backend.ts` is gone. Cards ask the session for live choices.
- [ ] `step-edit.tsx` has no property tests.
- [ ] Rows 6, 11, 12 and 13 of the table hold on all three. The interaction suite also
      checks expressions for row 11, and row 12 where Code can be broken.
- [ ] A host that opens a session closes it in effect cleanup.

Structured applies every edit at once and has no results, so row 6 has nothing to show
there. It holds because no state in which an edit runs is ever published.

Decisions made in this slice:

- **A conflict that only the server can see ends the session.** The Enso adapter first
  checks an edit against the revision it shows. If the server still answers `conflict`,
  the project has moved on and this page cannot fetch the newer version, so every later
  edit would conflict too. The adapter publishes `connection: "lost"`, and the edit or
  history step is `rejected` with the reopen message, because nothing was saved. The user
  sees the existing banner and stale results, and entered text stays. A server that
  is only busy is still at the revision that this was sent for and says so in its reply, so
  that is an ordinary refusal and the session stays open.

  One gap was left while Code still went to the client directly. If Code finished on the
  server just before an undo, redo or commit arrived, the session could end although the page
  was about to follow. Slice 9 closed it by sending Code through the session, which refuses
  the others with `conflict` until the Code is answered.

  Rejected: leaving the session open, which invites the user to start again in vain. Also
  rejected: a new state for it, because the only remedy is the same as for a lost connection,
  and fetching the newer project, which the server does not offer. A conflict reported for
  **Code** keeps its own rule from slice 3. A backend that can supply the newer document
  publishes it and answers `conflict`, and nothing in the shared UI changes.
- **An unknown outcome says so.** `editProblem` in the SDK gives the message for every
  result that was not confirmed. For `unknown` it adds "Your change may have been saved."
  to the backend's reopen message. Cards, names, expressions, wires, deletion and history
  all use it. The value stays in its field. Pressing Enter there keeps the message instead
  of claiming that editing is unavailable. Rejected: a separate control or colour for this
  state, because reopening is the only thing the user can do.
- **A refusal does not call the user back.** The focus returns to a refused name or
  expression only if nothing else has it. A local project can refuse a value before the
  control that the user chose has the focus, so the check waits for that. Before this slice
  Bike and Structured took the focus back, and Bike sent the value again on every blur.
  That closed the menu which the user had just opened (#95).
- **Names and expressions stay buttons, at full strength, while they cannot be edited** (row
  12). The button is disabled in one way on every project. `StepEdit` marks it with
  `data-paused` while the canvas accepts no edits and no field is open, and one rule in
  `styles.css` keeps the text readable then. Before this slice Bike showed most of them as
  plain text and Enso faded them. Rejected: never fading them, which would also change what
  the user sees while a field is open, and read-only text instead of a button, which would
  lose the focus when an edit ends. This was an open question that the owner decided on 24
  December 2026.
- **A window or tab switch commits nothing** (row 13). `windowLeft` in `window-focus.ts` asks
  whether the whole document lost the focus. The three fields that commit on blur use it:
  `StepEdit`, the typed value of an argument and the name of a waiting call. Selects,
  checkboxes, the file chooser and conditions commit in other ways and are unaffected. This
  was the other question that the owner decided on 24 December 2026. The browser tests cannot
  switch windows, so only unit tests cover it.
- **A card's controls are never live when they would do nothing.** The canvas disables them
  whenever `canEdit` is false, and also while a call waits for its answer after its graph is
  already shown. Until slice 9 a Code draft on Enso reaches the canvas through `status`
  instead of `state.draft`, which disables them too.
- **Leaving a project never runs what was queued.** A canvas ends its hold with `resume: false`
  when it goes, because its cleanup can run while the session is still open and the user
  may just have agreed to discard the queued call. A canvas that stays, or a new one on the
  same session, runs what is queued. Hosts close their sessions in layout effect cleanup,
  so that none stays open after its canvas has gone.
  Bike was the exception until [slice 10](#10-one-host). It stays loaded behind another
  project, so its incomplete or refused cards were still there on return, although the user had
  agreed to discard them.
- **The focus follows a new card in the commit that draws it.** The canvas compares the
  graph before and after a call that creates something. Waiting for the promise of
  `calls.start` is too late, because the user's next key can arrive first. That promise only
  moves the focus to a call that waits for input, and never to one that was refused.
  [Slice 7](#7-pickers-and-wires) changed the last part.
- **Incomplete calls on Structured end when another project is opened**, after the question
  that asks about them. The session closed with them until slice 10, which keeps the session
  and discards the calls. Undo history belongs to the graph and stays.

What the hosts still pass beside the session, and which slice removes it:

- `legacy` on `WorkflowCanvas`, the `AsyncComponents` context and `callAdapter`, for
  pickers and wires (7). Wires on Bike and Structured still go to the engine or graph, which
  the session follows. The canvas sets `Disconnected` from the session for them.
- `locked` inside Structured's `legacy`, which also gates undo, redo, delete and the card
  controls while a dialog applies an edit (8) or a file loads (11).
- The rule that a card created on Bike does not take the focus, in
  `workflow-canvas.tsx` (7).
- `changeStep`, for Bike's insert and remove menus and the `Reconnect` form (8). Its branch
  for an engine without `graphControls` is dead, because no such engine can be opened. The
  same branch in `pickerOptions` goes in 7. Structured's dialogs already use the session.
- `editing` and `sourceEditor` on `Workflow`, and `status` on the canvas, for Code and results
  (9). On Enso the editor keeps its own draft until then, so `state.draft` stays empty in
  the app.
- `pendingStepId` on the canvas, which keeps Bike's menus on the card that is being edited
  (8).
- `connectEnso`, which gives the host the client beside its session (9).

Real engine, 24 December 2026, 2026.1.1-dev on Windows. The session suite and
`e2e/enso.spec.ts` had the editing switch that the owner authorised, except for the
restricted preview, which needs it unset.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 13 passed, 2 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

### 7. Pickers and wires

Depends on 6. `AddStep` and `Outputs` use asynchronous discovery only.
Adds `ComponentDescriptor.producer`, which `calls.start` then takes instead of a
`CallChoice`.

The rule in `workflow-canvas.tsx` that keeps the focus on **Add source** after adding a
card on Bike goes away here, because row 1 replaces it.

- [ ] `add-step.tsx` and `outputs.tsx` have no property tests.
- [ ] One query serves a whole drag, and an early drop still completes.
- [ ] Bike's canvas picker still lists "Filter · from stations".
- [ ] Rows 1 and 5 hold on all three.
- [ ] Components that arrive late do not move the focus from **Connect to an
      input…**, where an Enter would add a component and run it.

Decisions made in this slice:

- **Discovery answers `conflict` while a write or a draft blocks edits, on every
  project.** The answer could only lead to an edit that is refused. An open picker keeps
  its list, asks nothing until `canEdit` is true, and then asks only if the graph is
  another one. Enso used to ask its server, which was changing the project at the time.
  Rejected: answering from the last confirmed graph, because Bike's engine would have to
  plan against a graph that it hides. Also rejected: leaving it open, because then the
  shared UI must handle both.
- **A refused new card takes the focus only if nothing else has it.** The owner approved this
  on 24 December 2026. The canvas uses the ID
  from `calls.start` for a call that waits, as in slice 6, and now for a refused one too.
  The card has to be corrected or discarded, so it is where the user goes next. If they have
  already turned to something else, the focus stays there, as for a refused name. Before
  this slice Bike went to **Add source** and Enso left the focus nowhere. Structured answers
  before the button that was used loses the focus, so it stays there, as before.
  Rejected: always focusing the card, which interrupts the user. Also rejected: never doing
  so, which loses the place of a keyboard user on Bike.
- **The picker starts in search if its components are there at once.** Otherwise it starts on
  **Connect to an input…** and later answers do not move the focus. "At once" means before
  the browser can deliver another key. The picker measures it, so no flag says which backend
  is slow. On Enso a user who wants to search presses Tab or clicks first. Whenever the picker
  opens, and again if the graph changes while it is open, an answer that is there at once is
  also drawn at once, so that no frame shows the picker empty. Enso still shows its loading
  state.
- **Connecting an output returns the focus to it.** The browser would do that as the menu
  closes, but the button is still disabled at that moment. The canvas repairs it only if
  nothing else has the focus. A swap always returns there, as before.
- **A wire that is being committed counts as a running call on every project**, as it did on
  Enso. On Bike and Structured the project cannot be left until it settles.
- **An edit that is refused at a new revision leaves the wire menu open** with its reason. Any
  other change of revision closes the menu and ends a drag.
- **Structured describes a ready connection by the name of its input.** The menu did this for
  Structured alone. Its planner has no source text to show.

This slice left three questions, which the owner answered on 24 December 2026:

- **Should a refused new card take the focus** when nothing else has it? Yes, as built.
- **What should the picker buttons do while a name or expression is open?** Bike's pickers
  opened and asked the user to finish that field first, and on Structured and Enso the buttons
  were disabled. They are to be disabled on every project and say why. [Slice
8](#8-card-and-input-menus) builds it.
- **Where should the focus be while Enso loads the components for Add source?** It was on
  **Cancel** and moved to search when they arrived, so an Enter meant for **Cancel** could add a
  component. Search is to be there from the start, with the focus, and Enter is to do nothing
  until then. [Slice 8](#8-card-and-input-menus) builds it.

What the hosts still pass beside the session, and which slice removes it:

- `engine` on `WorkflowCanvas` and `StepView`, with `menus` and `pendingStepId`, for Bike's
  insert and remove menus and the `Reconnect` form (8). `changeStep` and its helpers in
  `graph-edit.ts` go with them.
- `locked`, while one of Structured's dialogs applies an edit (8) or a file loads (11).
- `editing` and `sourceEditor` on `Workflow`, `status` and `drafted` on the canvas, and
  `connectEnso`, for Code and results (9).
- `WorkflowSession.operations`, for completions in Code (9). Nothing in the app calls
  `connect`, `canConnect` or `previewConnection` on the engine any more (12).

Real engine, 24 December 2026, 2026.1.1-dev on Windows. The session suite and
`e2e/enso.spec.ts` had the editing switch that the owner authorised, except for the
restricted preview, which needs it unset.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 13 passed, 2 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

Twenty drags on a project with four cards each sent one request. Every answer came in under
30 ms, and the inputs were marked within 30 ms of the drag starting. A drop before the answer
opens the menu, which the suite checks by holding the answer back.

Existing tests that changed:

- `e2e/build.spec.ts` expects the focus on a card that was added on Bike (row 1).
- `enso-session.test.ts` loses the connection through `controls`, because discovery no longer
  reaches the server while an edit runs. Its assertions are the same.
- `alternate.test.tsx` declares `append: true`, because the canvas now reads the capability.
- `remote-picker.test.tsx`, `calls.test.ts` and `card-controls.test.tsx` supply a session
  instead of the old props. Their assertions are the same.
- `bike-controls.test.ts` checks discovery through the session, because the helpers that it
  called are gone.
- `discovery.test.ts`, `step-graph.test.ts` and `structured.test.ts` expect `producer`,
  `typeName` and the description of a ready connection.

### 8. Card and input menus

Depends on 7. Shared menu from `actions`, `sources` and `insertable`.

- [ ] Bike and Structured offer insert and bypass from the same component.
- [ ] Structured's move, swap and connect-from remain, with reasons shown.
- [ ] Rows 2, 3 and 4 hold. The `Reconnect` form is gone.
- [ ] Every **+** is disabled with the reason while a name or expression is open.
- [ ] A picker without **Connect to an input…** starts in search while its components load.
- [ ] A call is added to the output that it was discovered for, on a node with several.

One component of each kind serves every project. `CardMenu` is the popover of a card, `InputMenu`
the dialog of an input port, and `ComponentPicker`, taken out of `AddStep`, the browser that
inserts a step. A canvas has one input menu and one picker for insertions, which the wire's **+**,
the card menu and the input menu all open. `StreamAction`, `Reconnect`, `changeStep` and
Structured's node, input and insert dialogs are gone.

Decisions made in this slice:

- **Every card offers Bypass**, disabled with the backend's reason where it is impossible. Row 2
  asks for the reason, and one rule needs no list of the steps for which it is worth saying.
  Rejected: leaving it out for sources, because then nothing says why it is missing.
- **Structured lists places to move to only for a filter.** It drops them for another step,
  because each would repeat the reason that **Bypass** already gives. The list stays in the
  Structured adapter, which knows that rule.
- **Bike keeps "Insert filter" as the name of the component.** Its adapter supplies it, and row 3
  only names the button.
- **The step that was inserted takes the focus.** Row 1 asks for that after adding a card, and an
  insertion adds one. The picker stays open while the edit runs, and closes before the focus
  moves, because nothing behind a modal dialog can take it.
- **An entry that cannot be used keeps its place and can take the focus.** It has
  `aria-disabled` instead of `disabled`, so a screen reader can reach its reason, and the user
  does not lose their place in the menu while an edit runs. A menu shows older entries until those
  for the new revision replace them, for the same reason.
- **The icon of a card stays a button while a field is open if the card can be shown in Code.**
  Reading needs no edit. The other entries give the reason. Without Code nothing in the menu could
  be used, so the button is disabled, as before on Structured.
- **A refusal is a new alert each time.** `useProblem` numbers them, and `ProblemAlert` uses the
  number as its key. The connection menu, the card menu, the input menu, the insertion picker and
  the canvas share it. The reason for a connection whose menu has already closed, as after a lost
  connection, is shown beside the output instead.
- **An edit from a menu counts as a running call, and its reason always has a place.** The canvas
  commits for the card menu, the input menu, the insertion picker and a deletion, and marks itself
  busy as it does for a wire. A popover can be closed while its edit runs, and a browser can force
  a dialog shut, so the menu says whether it could show the reason. If not, the canvas does.
  Rejected: keeping the popover open until the edit ends, because it closes when the user turns to
  something else. When the edit succeeds, the focus only returns to the icon from the menu itself.
- **A menu that cannot ask for its choices says "Nothing can be edited right now."** Nothing
  reaches this today, because every state that blocks edits also blocks the menu.
- **A refused connection keeps its place.** The focus returns to that choice if it is still
  enabled, then to the first choice, then to **Cancel**. As before, a choice that Bike refused
  while running it belongs to the revision before, so choosing it again asks to start again.
- **A call holds the output it is added to, not only its node.** Before a refresh or a submission
  the SDK checks that the output is still there. If it is not, the card says "Output
  unavailable.", and the backend is not asked, because a server can take such a query for a fault.
- **An edit that changes nothing is not taken for a success** in these menus. The preview already
  disables an entry that would change nothing, so this needs a backend that decides otherwise.

`nothingFocused` in `window-focus.ts` is the one check for whether a control may be given the
focus. Four places in `arguments.tsx` still compare `document.activeElement` with the body
themselves, until slice 12.

Limits:

- The reason on a disabled **+** is a tooltip and a text for screen readers. A sighted user of the
  keyboard cannot reach it, because a disabled button does not take the focus. To be revisited.
- The input menu is one component on the canvas of every project, but only the port button opens
  it, and a card has that button only if it has no expression. Today that means Structured. On Bike
  and Enso, `sources` is therefore exercised by contract and unit tests alone. Neither had an input
  menu before this slice either.
- The interaction suite does not check an edit whose menu was closed while it ran. Structured
  applies it at once, Bike's cannot be held back in a browser, and Enso has no edits in its menus.
  `menus.test.tsx` checks it on Bike and Structured.

What the hosts still pass beside the session, and which slice removes it:

- `locked`, while Structured loads a file (11).
- `editing` and `sourceEditor` on `Workflow`, `status` and `drafted` on the canvas, and
  `connectEnso`, for Code and results (9).
- `WorkflowSession.operations`, for completions in Code (9).
- Nothing in the app calls `change`, `canPatch` or `canReconnect` on the engine any more, or
  reads `insert` or `replacements` from a step. They go with `StepEdit` (12).

Real engine, 25 December 2026, 2026.1.1-dev on Windows, on the final code of this slice. The
session suite and `e2e/enso.spec.ts` had the editing switch that the owner authorised, except for
the restricted preview, which needs it unset.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 13 passed, 2 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

Existing tests that changed:

- `branch.spec.ts` and `component-browser.spec.ts` choose **Bypass** instead of confirming
  **Remove** (row 2), and expect the wire's new name (row 3). `import.spec.ts` expects "Insert
  before total" (row 3).
- `project.spec.ts` no longer checks that **Remove busy** is absent, because nothing has that name.
- `structured.spec.ts` closes the card menu with Escape, because a popover has no **Cancel** (row
  4), and expects the wire's new name (row 3). It also checks two reasons.
- `pickers.test.tsx` expects disabled buttons with a reason on every project while a name is open,
  and the focus on the refused connection.
- `structured-project.test.tsx` waits for the menu's answer. Its test for readable names during a
  dialog's edit is gone with that dialog. `pickers.test.tsx` covers it for every project.
- Tests of `changeStep`, `StreamAction` and the menu for a step's `insert` in
  `bike-controls.test.ts` and `alternate.test.tsx` are gone with those. `menus.test.tsx` covers
  insert and bypass, a failed run and a second try on both projects.

### 9. Code, results and Inspector

Depends on 6. `Workflow` and `SourceEditor` read the session. Adds
`SourceDrafts.complete`.

Backends differ while Code runs, so the editor must follow `state.draft`:

|                                                            | Bike                                | Enso                                           |
| ---------------------------------------------------------- | ----------------------------------- | ---------------------------------------------- |
| Newer text typed during a run                              | `editing`, can be submitted at once | `pending`, and `submit` returns `conflict`     |
| First `submit` once newer text exists and its run succeeds | `superseded`                        | `committed`, with the newer text still a draft |
| Draft afterwards                                           | `editing` at the current revision   | `editing` at the current revision              |

While the connection is open, the editor submits whenever the draft becomes
`editing` and the delay has passed. It must not infer from a result that no
draft remains, or treat that `conflict` as final. Only
`draft.status: "conflict"` means that the text cannot be submitted.

A discard may or may not clear that status. It does when the backend has the
newer document, as after an edit in the same page. The current Enso adapter
cannot clear a conflict that its server reported. The contract does not
distinguish the two, and the UI does not need to. After a discard it shows
whatever `state.draft` holds, with its diagnostic.

- [ ] `SourceEditor` has one path for drafts, Escape and completions.
- [ ] Cards and Inspector use the same results lookup on every project.
- [ ] Mixed line endings, local undo and cursor tests pass unchanged.
- [ ] `diagnostics` appear on the card and in the Inspector, proven with an
      in-memory backend that commits failed evaluations.
- [ ] The call that confirms reused names carries the mapping it approves, and a
      different mapping asks again.
- [ ] Rows 7, 8 and 10 hold. The interaction suite also checks row 10.

`Workflow` takes a session and nothing about a backend. `documentCards` in `cards.ts` joins the
steps of the document with their results and diagnostics, for the cards and the Inspector.
`useCode` in `use-code.ts` decides when Code is submitted. `SourceEditor` only edits text.

Decisions made in this slice:

- **The contract does not say whether a discard can clear a conflict.** The issue asked this slice
  to decide. The user does the same thing in both cases: copy the text, then press Escape. What
  happens next is in the state. Either the draft goes, or a `conflict` stays whose text is that of
  the document, and its `diagnostic` says to reopen the project. The editor can tell the two apart
  by that, so its status then no longer speaks of a draft to copy, and leaving the project asks
  nothing. A conflict whose text happens to be that of the newer document has no `diagnostic`, and
  its status says that Escape clears it. Rejected: a flag on the draft,
  which nothing would act on before the discard. Also rejected: publishing `lost` for such a
  conflict, as [slice 6](#6-cards-history-and-deletion) does for a card edit. Code keeps its rule
  from slice 3, because the text would then have to stay after Escape as well.
- **The editor submits a text once.** It submits whenever the draft becomes `editing`, but a
  question about reused names also leaves the draft as `editing`. So it does not submit a text that
  is still waiting for its answer, or a draft that is unchanged since the last one. This relies
  on a rejected text staying `invalid`, which the contract now says and the suite checks.
- **The editor reports a composition, not the host around it.** CodeMirror deletes a selection of
  several lines as a composition starts, before React hears of it. On Bike the empty text
  ran first, and the cards vanished. Only a browser shows this, so the interaction suite
  checks it.
- **Local undo is only divided where submissions follow a pause.** A project whose `submitDelay` is
  0 submits every keystroke, and dividing there would undo single letters.
- **Completions are asked for with offsets in the source itself.** The editor converts them, because
  it counts every line break as one character. Bike's adapter supplies `complete` through a hook of
  that name on the engine's adapter. `WorkflowSession.operations` is gone. The adapter's own
  `operations` hook stays until slice 12, for `append`, which only tests call.
- **"Stale" means that `canEdit` is false**, for cards and the Inspector alike. The three things that
  block an edit are the three that make results stale.
- **An engine that reports no results shows "Result unavailable".** The cards used to fall back on
  the results in the steps. No project in the app relies on that.
- **Bike still opens with Code shown and Enso without it.** The host says so with `showCode`,
  which no capability implies. See the question below, which the owner has since answered.
- **Leaving with a draft still depended on the host.** A project that stays loaded behind another one
  kept its draft and its open field, so Bike did not ask. [Slice 10](#10-one-host) changed that.
- **After a refusal the focus returns to the card**, not to the control that was used, which
  has often gone or was closed on purpose.
- **A refusal on the canvas is cleared when the history position moves.** A refused edit can move
  Bike's revision, but never that.
- **A step whose picker was forced shut takes the focus only if the user went nowhere else**, as
  the card menu does. Row 1 still applies to everyone who waited.
- **"Nothing can be edited right now." can appear in the card menu in two states**: when it is opened
  while an edit runs on Bike, and when Code changes before the first choices arrive. It gives way to
  the choices in both. The input menu cannot show it. Only Structured has that menu, and it never
  has a pending edit or a draft.
- **Opening an Enso project takes an `AbortSignal`** instead of handing out the client. Leaving
  while it opens still has to release the project at once. A project that opened but cannot be shown
  is released as well, so that **Retry** can open it.

Question for the owner: should every project start with Code open, or closed? Bike opened it
and Enso did not, as before this slice. [Slice 10](#10-one-host) builds closed, as row 14, which the
owner approved on 25 December 2026.

Limits:

- CodeMirror reads text input in another way in Chrome on Android. Row 10 has only been checked in
  Chromium on the desktop.
- The question about reused names is a dialog of the browser, as before.
- When only reopening helps after a conflict, Escape removes the text for good. Local undo cannot
  bring it back, because the editor starts anew with the text of the document. The status says to
  copy it first.
- "Live editing paused" also shows while Code is closed, with no control beside it. **Enable live
  editing** appears once there is a draft. A card edit asks for permission by itself.

What the hosts still pass beside the session, and which slice removes it:

- `locked`, while Structured loads a file (11).
- `active` and `showCode` on `Workflow`, for a project that stays loaded and how it opens (10).
- The engine beside Bike's session, for `ProjectBar` and its files (10).
- `operations` and `append` on the engine and its adapter (12).

Real engine, 25 December 2026, 2026.1.1-dev on Windows, on the final code of this slice. The
session suite and `e2e/enso.spec.ts` had the editing switch that the owner authorised.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 13 passed, 2 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

Existing tests that changed:

- `source-editor.test.tsx`, `alternate.test.tsx`, `menus.test.tsx`, `remote-card.test.tsx`,
  `remote-picker.test.tsx` and `workflow.test.tsx` supply a session instead of the old props. Their
  assertions are the same, with one exception: the test for "Nothing can be edited right now."
  opens the menu during an edit, because a draft now disables the icon.
- `profile.test.tsx` expects "Result unavailable" from an engine that reports no results.
- `bike-source-drafts.test.ts` approves reused names with their mapping.
- Two tests in `enso-session.test.ts` reach the client through the provider, because
  `connectEnso` is gone. Their assertions are the same.
- `projects.test.ts` reads the client's graph and snapshot directly. `Project.read` repeated them and
  had no other reader, so it is gone, with the one assertion that compared the two.

### 10. One host

Depends on 8 and 9. Every File entry is a provider that opens a session.

- [ ] Structured runs through `Workflow` with an Inspector (row 9).
- [ ] Shell and workspace no longer branch on an example's identity.
- [ ] `ProjectBar` takes a `StudioSession` and reads `SessionFiles` for Bike.
      Structured keeps its own file controls until slice 11.
- [ ] Bike and Structured keep their undo history when switching. Enso
      still closes. Read-only Edit never shows another project's Undo.
- [ ] Leaving a refused name asks on every project, and cancelling keeps the text.
- [ ] Agreeing to discard card edits discards them on Bike too.

An entry of the File menu is a `StudioProvider` in `src/studio-providers.ts`. It has a label, a
note for the header, an `open(signal)` that resolves with a `StudioSession`, and `stays` if the
project remains loaded behind another one. `Shell` lists the providers and `Workspace` shows the
chosen one. Neither knows which project that is. `Workflow` takes a session and nothing about how
the project opens or whether it stays.

Decisions made in this slice:

- **One question before leaving, on every project.** It asks about everything that is not confirmed:
  an open field, a refused or unsubmitted value, an open condition, an incomplete call and a Code
  draft. Rejected: leaving Bike without a question, because its work was still there. The user could
  not see it, no other project behaves that way, and a hidden draft blocks every edit on return.
- **Agreeing discards.** `StudioSession.discard()` drops the draft and the calls, and the canvas
  starts anew, because text in a field exists only there. Calls that Redo could return go as well,
  since a discarded edit must not come back. The user is not told, and the owner approved this on
  25 December 2026. Calls go before the draft, or a queued one would run
  as soon as the draft no longer holds it back. A call that is already running goes on, and comes
  back with its reason if it is refused. Studio never gets there, because it does not leave while
  something runs. Rejected: closing the session and opening another,
  which on Bike starts DuckDB again and loses the undo history that has to stay.
- **Nobody leaves while something runs**, without a question, as before. This now includes Code on
  Bike, so that a project that is hidden never changes.
- **A question names what would be lost.** If a card and Code are both unfinished it names both,
  because agreeing discards both.
- **A hidden project has no place in the menus.** The host gives it no `EditSlot`, `FileSlot` or
  `LeaveGuard`, which replaces `active`. It stays mounted, so folded cards, an open Inspector and
  Code are as the user left them. Rejected: unmounting it, which loses those.
- **"Read-only workflow" comes from the session.** The canvas says so in **Edit** if the capabilities
  allow no edit at all. "Read-only" and "Temporary project" in the header are the provider's note,
  because the header shows them before the project is open.
- **The host restores saved work through `SessionFiles`.** `openProject` reads `storageKey`, prepares
  the text and opens it. Text that cannot be read, or that lacks its data, is kept and explained, as
  before. The explanation offers a new project only if `files` can create one. `ProjectBar` shows
  nothing for a session without `files`. Replacing a project starts its view anew, so the Inspector
  closes, as before.
- **The Bike adapter supplies `files`** in `src/bike-files.ts`, and `openBikeSession` returns a
  `StudioSession`. `WorkflowSession` no longer has files, so no engine reaches the app.
  It takes the session's core and writes the Code that the core has confirmed. It first read the
  engine's snapshot, which can hold Code that was evaluated and still waits for an answer about
  reused names. A save that waited for the browser's lock could then have written that Code. The
  review of the pull request found it. It refuses to write a project that has no Code.
- **A core that cannot be presented is closed by `createStudioSession`.** Each host used to do this
  itself. The message "Could not open this project for editing." is gone, because only a Bike engine
  without graph editing led to it and none can reach the host.
- **Structured passes its own file controls as `controls` of its provider**, until slice 11. They
  replace `ProjectBar` and get the same props.
- **A project that opens at once is drawn before the browser paints**, so no frame says that it is
  opening. An end-to-end test watches the frames.
- **The Inspector shows every input of a card without an expression**, also a value that the card
  shows as an argument. Code and Logs are left out for a project that has no Code and runs nothing.
- **The Code status is unchanged.** It takes any diagnostic on a conflict to mean that Escape cannot
  clear it. A document could only move under a draft in a hidden project, and leaving discards the
  draft. Revisit it if that changes.

Limits:

- The focus check in `step-edit.tsx` relies on the menu heading taking the focus when it is clicked.
  Safari may not do that, and then a refusal could still close the menu there. This has not been
  tested, because Playwright's WebKit was not installed where this slice was built.
- Structured never shows a stale result, because it has no results and applies every edit at once.
- Choosing another project while something runs gives no feedback. The File menu closes and nothing
  else happens. A short status message is a follow-up for slice 11.
- If the DuckDB worker crashes during an edit on Bike, the edit never ends, because DuckDB drops the
  requests that it was working on. The project then stays busy and cannot be left, so only a reload
  helps. Before, it could be left if the edit was of a name or an expression.

What the hosts still pass beside the session, and which slice removes it:

- `controls` on a provider, with `unsaved` and `onLoading`, and `loading` and `onUnsaved` on
  `Workflow`, for Structured's file controls (11). `locked` on the canvas goes with them.
- `structured-project.tsx` still holds the graph behind its session, to save and replace it (11).
- `operations` and `append` on the engine and its adapter, and what [slice
12](#12-remove-the-legacy-surface) lists (12).

Row 14 also changed tests. `branch`, `connect`, `filter`, `import`, `linked`, `profile` and
`trace.spec.ts` open Code before they use the editor, and so do `alternate`, `code` and
`menus.test.tsx`. Their assertions are the same.

Existing tests that changed:

- `e2e/filter.spec.ts` accepts the question about its broken draft and expects the draft to be gone
  on return. It used to expect the draft and its message.
- `e2e/profile-adapter.spec.ts` edits through the session that `openBikeSession` returns. Its
  assertions are the same.
- `e2e/session.spec.ts`: interaction 14 has no exception for Structured. 15 asks on every project and
  covers three kinds of work.
- `workspace.test.tsx` opens projects through providers. The test for a project whose cards cannot be
  shown now says which layer released it. The one for a Bike engine without graph editing is
  replaced by a test of `createStudioSession` and one of a DuckDB that does not start.
- `remote-card.test.tsx` expects an open field to be gone after the user agreed to leave.
- `structured-project.test.tsx`, `source-editor.test.tsx`, `alternate.test.tsx` and
  `menus.test.tsx` supply a provider or a session. Their assertions are the same.
- `studio.test.ts` is gone with `useOpenSession`. `workspace.test.tsx` covers opening once, closing
  and StrictMode.
- The Enso double opens a project again with the Code that it saved, as the server does.

Real engine, 25 December 2026, 2026.1.1-dev on Windows, on the final code of this slice. The
session suite and `e2e/enso.spec.ts` had the editing switch that the owner authorised, except for
the restricted preview, which needs it unset.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 14 passed, 2 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

### 11. One project bar

Depends on 10. Structured uses `ProjectBar` through `SessionFiles`.

- [ ] Structured keeps automatic saving, protection from other tabs,
      recovery of an unreadable graph only after confirmation, and the size
      limit.
- [ ] Saved projects and exported files from before this work open.
- [ ] `structured-project.tsx` is deleted.

`src/structured-files.ts` is all that is left of Structured in the app. It opens the graph and
supplies its `files`, as `src/bike-files.ts` does for Bike. A provider can no longer bring controls
of its own, and `Workflow` takes nothing but a session.

Decisions made in this slice:

- **`ProjectBar` has one set of rules for saving, and it is the stricter one.** It saves from the
  first edit after opening. A Structured graph keeps its revision in the file, so "the first edit"
  is no longer "a revision above 0". It compares what the browser holds under the lock, as before.
- **Storage that cannot be read is not the same as empty storage.** `openProject` keeps the
  difference. The next edit is saved if the storage turns out to be empty. If it holds a project,
  nothing is written until the user has seen in the dialog that the copy would go, and only if it is
  still the same text then. Opening the dialog is not consent. What the browser holds is read when
  the dialog opens, and not when a file is picked as before. That is as safe, because it is compared
  again under the lock. A reload opens the saved project, so the texts say that first. Before, Structured saved nothing
  until a file had been opened, even over empty storage, and Bike could not recover at all.
- **An empty project in place of one that cannot be read can be used, and is not saved.** Structured
  worked like this, and without it a user who has no other file would be stuck. A sample is still
  not shown, because it could be taken for the lost work. The host decides this from the graph, so
  no flag says which project it is. Structured could also offer **New Project** and hide the canvas
  until then, as Bike does. Built as on `main`, as both reviewers recommend, and approved by the
  owner on 25 December 2026.
- **Bike holds back Open and New while a value is refused**, as Structured did on `main`. Built as
  both reviewers recommend, and approved by the owner on 25 December 2026.
- **Structured has no New Project**, as before. `files.create` is optional.
- **Warnings about saving stand above the canvas**, where Structured had them. Bike's lay over the
  canvas and were cut off in a narrow window, which the screenshots of this slice showed. The header
  has no slot for projects any more. Built as both reviewers recommend, and approved by the owner
  on 25 December 2026.
- **`LeaveGuard` says what is unfinished.** It is set exactly while leaving would ask or be
  refused, and it tells `ProjectBar` whether a change runs, a field is open or another edit is not
  confirmed. The bar follows it while its dialog is open and needs no other signal from the canvas. Rejected: asking the
  question about leaving here too. The user has just been told that the project is replaced, and
  can finish the edit first.
- **The host gives the focus back after a replacement**, not the bar, whose dialog has gone.
- **Only the project that comes in may use the agreement to replace a saved one.** The agreement is
  kept with the stored text, which the bar of the project on show can still read until it has gone.
  A save of that project which still waited for the lock could therefore have written it over the
  saved copy that was found later. The bar now gives up its own saves as soon as the user agrees.
  The review of the pull request found it.
- **The guard answers "busy" while something runs**, which is not a refusal by the user. The shell
  shows the message, so that no project has one of its own. It goes when the user switches, and
  otherwise after 8 seconds. Rejected: taking it away when the change ends. On Bike that is after
  some milliseconds, and nobody could read it.
- **The adapter words the refusal of what a file says, and the bar that of the file itself.**
  Structured says "Invalid graph file. Your graph is unchanged.", as before, and not what the parser
  found. The bar explains a file that is too large, is not UTF-8 or cannot be read, because it reads
  the file for every project.
- **The export dialog speaks of code and rows only if there are rows to include.** Neither exists on
  Structured. "Without reconnecting data" depends on `missingInput` instead: a stored text that
  cannot be read, or that was only found later, says nothing about its data.
- **The focus is on Cancel once a file has been read**, unless something else has it. It is the safe
  choice, and Structured had it there on `main`.

Limits:

- A message about storage names another tab even if something else changed it.
- The message of row 15 can stay for up to 8 seconds after the change has finished.
- The reason on a disabled **+** is still only a tooltip and a text for screen readers. This slice
  does not touch those buttons.
- Structured applies every edit at once, so nobody can see row 15 there. The rule is the same, and a
  unit test holds an edit back to check it.

What remains beside the session, and which slice removes it:

- `operations` and `append` on the engine and its adapter, and what [slice
12](#12-remove-the-legacy-surface) lists (12).

`src/test/saved-projects.ts` holds what the application at 4bee98e wrote to the browser and exported,
for both projects, with every version from 1 to 6 of a Bike file. Unit tests open it through the
adapters, and `e2e/project.spec.ts` in the browser.

The interaction suite has two more interactions:

- 17 saves, exports and replaces a project, and asks first. Enso skips it, because it has no files.
- 18 checks row 15. Structured skips it. The skip fails if one of its edits is ever seen to run.

Existing tests that changed:

- `structured-project.test.tsx` is now `structured.test.tsx`, for the menus. What it checked about
  files is in `project-files.test.tsx`, which runs every rule for Bike and Structured.
- `e2e/structured.spec.ts` opens and exports through the shared dialogs. It expects the shared
  words for a change in another tab, and the focus on **File** after a file has replaced the graph.
  The test for a file that is too large also makes `arrayBuffer` fail, which is what Studio reads.
  The test for a frame that says "Opening" now looks for a status, because the closed dialog of the
  project bar is on the page too and its text starts with that word. It also checks that a project
  that takes a while does show one.
- `leaving`, `menus`, `remote-card` and `structured.test.tsx` expect "busy" where they expected
  false. The one test of `onUnsaved` now checks the guard.
- `project-bar.test.tsx` checked the end of the advice with `/.$/`, which matches anything.
- The contract check for `discard` had no call to give up. It now leaves one that waits and one that
  was undone.

Real engine, 25 December 2026, 2026.1.1-dev on Windows, on the final code of this slice. The
session suite and `e2e/enso.spec.ts` had the editing switch that the owner authorised, except for
the restricted preview, which needs it unset.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 15 passed, 3 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

### 12. Remove the legacy surface

Depends on 11. The four places in `arguments.tsx` that compare `document.activeElement` with
the body move to `nothingFocused` here, unless an earlier slice touches them.

- [ ] `StepEdit`, `StreamEdit`, `Connection`, `Operation`, `CanvasEditor`,
      `RemotePicker` and `CallAdapter` are gone from the SDK and features, and so are
      `insert` and `replacements` on `Step`.
- [ ] `EvaluationAdapter` has no `patch`, `planConnection`, `operations` or
      `reconnect`.
- [ ] A test fails if session property tests return to `src/features`.
- [ ] The known-difference list is empty. Only capability skips remain.
- [ ] SDK and main READMEs describe the interface and how to add a backend.

The search before the removal found no call of any of these outside tests. In the app only the two
Bike engines, the real one and the test fixture, still supplied the four hooks.

Decisions made in this slice:

- **Two names stay, because they mean something current.** `StepEdit` in `step-edit.tsx` is the
  field that edits a name or an expression in place, on every project. `Operation` in
  `sdk/src/structured-document.ts` is the kind of a Structured node. The package does not export it.
- **Bike keeps its planning, with types of its own.** `patchBikeSource` takes a `BikeStepEdit` and
  `planBikeConnection` a producer and an input. `editableExpression` left `Step` as well, because
  only the old card edit read it.
- **A test reads the source of `src/features`** (`src/features/session-shape.test.ts`). It parses every
  file that is not a test. Imports have to be on a short list, so a new adapter or engine is refused without
  anyone listing it. Exports of the SDK that belong to a backend, property tests, questions about a class, and
  words that name a backend are refused too. The names of the projects come from the File menu. Rejected: the
  search from the acceptance list alone, because it knows seven property names and only one way of writing the
  test. Also rejected: a lint rule, because Biome's restricted imports cannot see property tests. The test found
  one leftover, the name of a CSS class.
- **An edit names what it created and changed.** This is [rule 11](#contract-rules). `calls.start` relied on it
  and nothing said so. The contract suite now checks it for every adapter. Bike, Structured and Enso already
  did it. The in-memory backend and the example did not.
- **A project words its own notes about data.** `SessionFiles` has `dataNote` and `pasteExample`, which took two
  texts about Bike out of the shared dialogs. What the user reads is the same.
- **The interaction suite is not extended to backends without wires.** The SDK README says what it needs, which
  interactions can be skipped, and what to do instead. The list was checked by registering the example in the
  suite for one run. Interactions 2, 7, 8, 9 and 10 failed, and 11 can neither run nor be skipped, because
  the example can delete. The check behind the skip of 3 now copes with a project without outputs. Rejected:
  making the members of `Studio` optional now, because no project in the app would use it.
- **The list of known differences stays, empty.** A new backend may need it for a while. No interaction
  uses it now.
- **The dialogs name unfinished work in the words of the question about leaving.** `LeaveGuard.work`
  carries them, so there is one wording. If a card and Code are both unfinished, both are named.
- **The end of a change is said in the same element that said that it runs.** A screen reader hears a
  region change only if the region was there before. The sentence is visible too, above the choices that
  appear.
- **The example in the SDK README is a backend that the tests run** (`src/test/number-session.ts`). It passes
  the contract suite and is used on the real canvas, so the walk-through cannot go out of date without a
  test failing.
- **An approval of reused names counts each rename once.** `approves` in `sdk/src/source-session.ts`
  compared the approved list with the one shown by length and by membership. If two steps shared a
  name, one approved rename could stand for two, and a mapping that the user had not seen could be
  applied. No backend in the repository produces such names. The review of slice 9 found it.

What the user sees, beyond the table of [visible differences](#visible-differences):

- **Download stored workflow** saves as `workflow-stored.json`, or `workflow-stored.graph.json` on
  Structured. Before, it had the name of an exported project.
- If a saved project was found later, the **Export project** dialog says "An export does not change it. To
  replace it, open the exported file." Before, it said that replacing the project here overwrites it.
- With an unfinished Code draft, the dialogs say "Finish or discard unsaved changes in Code first." Before,
  they spoke of a card edit.
- Once a change that a dialog waited for has finished, the dialog says "The change has finished. You can go
  on."

Limits:

- **The reason on a disabled + is out of reach for a sighted user of the keyboard.** It is a tooltip and a
  text for screen readers, and a disabled button does not take the focus. This is a known limit of the
  epic. A solution has to cover every disabled control, not only these.
- The menu entries that open the project dialogs are disabled while a change runs or Code is a draft. A
  dialog can therefore only speak of them if the change or the draft begins after the dialog has opened.
  Studio's own controls lead there rarely, if ever. Unit tests and the screenshots start it by script.
- No shared control reads `capabilities.configure`. A card has fields if its node has `parameters`.
- `graph`, `planGraphEdit`, `components` and `capabilities` are still optional in the type of
  `EvaluationAdapter`. `sourceSession` throws without them.
- The interaction suite only takes a backend that has wires. See the last step of the guide in the SDK README.
- One text about Bike is left in the project bar: a file of input rows that is too large says "Choose a
  station input file up to 2 MB."

Existing tests that changed:

- `sdk/src/session.test.ts` makes its card edits through `commitGraphEdit`. Eleven cases that only exercised
  `append`, `connect`, `change` with a stream edit, or the flags are gone, and one about a subscriber that
  undoes an edit at once has moved to `commitGraphEdit`. `edits.test.ts` and the contract suite cover edits that
  are superseded, refused, stale or repeated.
- `bike-source-drafts.test.ts` loses two cases of an old card edit that turned into a Code draft. A graph edit that
  reuses names is refused instead, which `edits.test.ts` checks. A third case now uses `commitGraphEdit`, and
  a new one covers a card edit that Code on the engine replaces while text is typed.
- `bike-graph.test.ts`, `bike-edits.test.ts` and `bike-operations.test.ts` no longer supply or call the old hooks.
  `bike-edits.test.ts` also checks a component that is not offered.
- The tests with a leave guard use the real one, from `createLeaving`.
- The frame test in `e2e/structured.spec.ts` looks at every status and not only at the first. With a hidden
  status put before the others, the old check no longer saw a project open, and the new one does.
- The test in `project-files.test.tsx` for the focus after a file has been read failed now and then, 15 times in
  144 runs on a busy machine. It assumed that jsdom leaves the focus on a disabled control. jsdom takes it away at the
  next frame, as a browser does, so a file that took longer than a frame made the dialog give the focus to **Cancel**,
  correctly. The test now has the focus on a control that is not disabled, and always waits for that frame. It passed
  144 of 144 runs under the same load.

Real engine, 25 December 2026, 2026.1.1-dev on Windows, on the final code of this slice. The
session suite and `e2e/enso.spec.ts` had the editing switch that the owner authorised, except for
the restricted preview, which needs it unset. The first two ran again after the review. The other three did not,
because the review changed neither the server nor the Enso adapter.

| Command                                                   | Result               |
| --------------------------------------------------------- | -------------------- |
| `pnpm exec playwright test e2e/session.spec.ts -g "Enso"` | 15 passed, 3 skipped |
| `pnpm exec playwright test e2e/enso.spec.ts`              | 6 passed, 1 skipped  |
| The skipped test, with `STUDIO_ENSO_EDIT` unset           | 1 passed             |
| `pnpm exec vitest run src/enso-engine.test.ts`            | 1 passed             |
| `pnpm test:server`                                        | 319 passed, no skips |

Slices 1 to 3 add SDK and adapter code only. From slice 4 the work changes
the shared UI. It was held back for the Enso component picker and graph-only
workflow changes tracked in #70. Those have landed on `main`, so slice 4 can
start once slices 1 to 3 have merged.

Slices 2 and 3 can proceed in parallel after 1. Slice 9 can proceed
alongside 7 and 8 once 6 has landed. The rest are sequential.

## Acceptance for the whole feature

On merged `main`, from the normal Studio entry point:

1. The interaction suite passes for Bike, Structured and the Enso double in
   CI, and for real Enso locally.
2. This command prints nothing:
   `git grep -nE '"(editor|read|discovery|operations|append|graphControls|readGraph)" in ' -- src/features ':!*.test.*'`
3. No shared component imports `WorkflowSession`, `StructuredGraph` or an
   Enso module.
4. A new in-memory backend in a test, implementing only `SessionCore`,
   renders and edits on the shared canvas with no change to shared code.
5. Existing Bike, Structured and Enso browser scenarios pass.
6. PRs that change the UI include screenshots of each affected project, in
   both themes and at a narrow width.

## Evidence at the end of the epic

Checked on the branch of slice 12, which holds all twelve slices. The acceptance list asks for merged
`main`, so the checks have to be repeated there once slices 8 to 12 have landed.

"Contract" is `sdk/src/session-contract.ts`, run by `structured-session.test.ts`, `read-only-session.test.ts`
and `create-studio-session.test.ts` in `sdk/src`, and by `src/bike-source-session.test.ts`,
`src/enso-session.test.ts` and `src/number-session.test.tsx`. "Interaction" with a number is that one in `e2e/session.spec.ts`. `session-shape.test.ts` is
in `src/features` and `projects.test.ts` in `src`. Any other test file without a folder is in
`src/features/workflow`.

### Epic #82

| Criterion                                                                                              | Where it is met                                            | Proof                                                                                                       |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| The interaction suite passes for Bike, Structured and the Enso double in CI, and for real Enso locally | `e2e/session.spec.ts`                                      | `pnpm e2e`, and the engine run in [slice 12](#12-remove-the-legacy-surface)                                 |
| The search for property tests prints nothing                                                           | `src/features`                                             | The command itself, and `src/features/session-shape.test.ts`, which covers more                             |
| No shared component imports `WorkflowSession`, `StructuredGraph` or an Enso module                     | `src/features`                                             | `session-shape.test.ts`                                                                                     |
| A new in-memory backend with only `SessionCore` renders and edits with no change to shared code        | `src/test/number-session.ts`, `sdk/src/lenient-backend.ts` | `src/number-session.test.tsx`, `results.test.tsx` ("edits a backend that supplies only the session core")   |
| Existing browser scenarios pass                                                                        | `e2e`                                                      | `pnpm e2e`, and `e2e/enso.spec.ts` on the engine                                                            |
| Screenshots of each affected project, in both themes and narrow                                        | The pull requests                                          | Slices that change the UI have them in the description of their PR. For slice 12 they are added with its PR |

### Slices #83 to #94

| Issue | Criterion                                                                                                | Proof                                                                                                                                                                                                                                                                                                           |
| ----- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #83   | The suite passes for Structured, and its read rules for read-only                                        | Contract in `structured-session.test.ts` and `read-only-session.test.ts`                                                                                                                                                                                                                                        |
| #83   | A Structured commit publishes once, before `commit` returns                                              | `structured-session.test.ts`, "publishes a commit before returning, so a local edit never shows as pending"                                                                                                                                                                                                     |
| #83   | No file under `src/` changes behaviour                                                                   | The diff of #71                                                                                                                                                                                                                                                                                                 |
| #84   | The suite passes for Bike, with late replies and failed edits                                            | Contract in `src/bike-source-session.test.ts`                                                                                                                                                                                                                                                                   |
| #84   | A failed edit reports the restored revision, and a discard or later edit gives `conflict`                | `src/bike-source-session.test.ts`, "reports the restored revision after a failed evaluation, with its log" and "conflicts instead of restoring when the engine sees a later …"                                                                                                                                  |
| #84   | Ambiguous renames return `confirm` and commit only when confirmed                                        | `src/bike-source-drafts.test.ts`, "asks before reusing names and commits only once confirmed"                                                                                                                                                                                                                   |
| #85   | The suite passes over the stubbed transport                                                              | Contract in `src/enso-session.test.ts`                                                                                                                                                                                                                                                                          |
| #85   | Every test in `projects.test.ts` still passes                                                            | `pnpm test`. Slice 9 removed one assertion with the code that it compared                                                                                                                                                                                                                                       |
| #85   | Requests are the same as before                                                                          | `src/enso-session.test.ts`, "sends exactly the requests that the client sends without the adapter"                                                                                                                                                                                                              |
| #85   | Declined consent and oversized edits send nothing and never pend                                         | `src/enso-session.test.ts`, "sends nothing and never waits when consent is declined" and "… when an edit is too large"                                                                                                                                                                                          |
| #86   | All three projects run in CI through the File menu                                                       | `playwright.config.ts` and interactions 1 to 18                                                                                                                                                                                                                                                                 |
| #86   | Each failing interaction is a known difference                                                           | The list in `e2e/session.spec.ts`, now empty. `e2e/session-suite.spec.ts` tests how it works                                                                                                                                                                                                                    |
| #86   | The ordinary build has no Enso entry                                                                     | `e2e/enso-client.spec.ts`, "the ordinary build has no Enso entry"                                                                                                                                                                                                                                               |
| #86   | The added CI time is recorded                                                                            | [Slice 4](#4-interaction-suite-on-todays-ui)                                                                                                                                                                                                                                                                    |
| #87   | Refresh, retry, resume and undo order are tested without React                                           | `sdk/src/incomplete-calls.test.ts` and `sdk/src/create-studio-session.test.ts`                                                                                                                                                                                                                                  |
| #87   | `local` and `immediate` are gone from `calls.ts`                                                         | `git grep -nwE 'local\|immediate' -- src/features/workflow/calls.ts` prints nothing                                                                                                                                                                                                                             |
| #87   | Card and argument tests pass with their assertions unchanged                                             | `arguments.test.tsx`, `card-controls.test.tsx` and `remote-card.test.tsx`, with the changes that slices 6 to 10 list                                                                                                                                                                                            |
| #88   | Rename, expression, undo, redo and delete use one path                                                   | `step-edit.tsx` and `workflow-canvas.tsx` call only the session. Interactions 9 to 11                                                                                                                                                                                                                           |
| #88   | `step-edit.tsx` has no property tests                                                                    | `session-shape.test.ts`                                                                                                                                                                                                                                                                                         |
| #88   | Row 6: results are stale while an edit runs                                                              | Interactions 4 and 10. Structured never shows a running edit                                                                                                                                                                                                                                                    |
| #88   | Row 11: names and expressions commit on Enter and on blur                                                | Interaction 9 and `step-edit.test.tsx`                                                                                                                                                                                                                                                                          |
| #89   | `add-step.tsx` and `outputs.tsx` have no property tests                                                  | `session-shape.test.ts`                                                                                                                                                                                                                                                                                         |
| #89   | One query serves a whole drag, and an early drop still completes                                         | `pickers.test.tsx`, "asks once per drag, and marks the inputs when the answer arrives" and "completes an early drop with the query that is on its way". Interaction 7                                                                                                                                           |
| #89   | Bike's canvas picker still lists "Filter · from stations"                                                | `pickers.test.tsx`, "lists what extends a card in Bike's canvas picker, and adds it to that card"                                                                                                                                                                                                               |
| #89   | Rows 1 and 5                                                                                             | Interactions 1, 2 and 7                                                                                                                                                                                                                                                                                         |
| #90   | Bike and Structured offer insert and bypass from the same component                                      | `card-menu.tsx`, `menus.test.tsx` on both. Interaction 12                                                                                                                                                                                                                                                       |
| #90   | Structured's move, swap and connect-from remain, with reasons                                            | `menus.test.tsx`, "moves a filter from the card menu, …", "connects an input from its menu, …" and "swaps two inputs from the menu of one"                                                                                                                                                                      |
| #90   | Rows 2, 3 and 4, and no `Reconnect` form                                                                 | Interaction 12, `e2e/branch.spec.ts` and `e2e/structured.spec.ts`. `git grep Reconnect -- src/features/workflow/graph.tsx` prints nothing                                                                                                                                                                       |
| #90   | A call goes to the output that it was discovered for                                                     | `sdk/src/incomplete-calls.test.ts`, "adds a call to the output it was discovered for, on a node with several"                                                                                                                                                                                                   |
| #90   | Every **+** is disabled with the reason while a field is open, and the source picker starts in search    | `pickers.test.tsx`, "disables every + with the reason …" and "starts to add a source in search, …"                                                                                                                                                                                                              |
| #91   | `SourceEditor` has one path for drafts, Escape and completions                                           | `use-code.ts` and `source-editor.tsx`, `code.test.tsx` on Bike and Enso. Interaction 13                                                                                                                                                                                                                         |
| #91   | Cards and Inspector use the same results lookup                                                          | `cards.ts`, `results.test.tsx`. Interaction 14                                                                                                                                                                                                                                                                  |
| #91   | Mixed line endings, local undo and cursor tests pass                                                     | `alternate.test.tsx`, "retains CRLF during edits …", and `source-editor.test.tsx`, "retains local undo and the cursor after automatic confirmation"                                                                                                                                                             |
| #91   | Rows 7, 8 and 10                                                                                         | `code.test.tsx`. Interaction 13                                                                                                                                                                                                                                                                                 |
| #91   | The confirming call names the mapping that it approves                                                   | `src/bike-source-drafts.test.ts`, "asks again when the approved mapping is not the one that the draft has now"                                                                                                                                                                                                  |
| #92   | Structured runs through `Workflow` with an Inspector (row 9)                                             | Interaction 14, `workspace.tsx`                                                                                                                                                                                                                                                                                 |
| #92   | Shell and workspace do not branch on an example's identity                                               | `session-shape.test.ts`, and `workspace.test.tsx`, "says what an entry is without knowing which one it is"                                                                                                                                                                                                      |
| #92   | `ProjectBar` takes a session and reads `SessionFiles`                                                    | `project-bar.tsx`, `project-files.test.tsx`                                                                                                                                                                                                                                                                     |
| #92   | Undo history stays on Bike and Structured, Enso closes, and read-only Edit shows no other project's Undo | Interaction 16 and `workspace.test.tsx`                                                                                                                                                                                                                                                                         |
| #92   | Leaving asks once on every project, and agreeing discards                                                | Interaction 15 and `leaving.test.tsx`                                                                                                                                                                                                                                                                           |
| #93   | Automatic saving, protection from other tabs, confirmed recovery and the size limit                      | `project-files.test.tsx` on both projects. Interaction 17                                                                                                                                                                                                                                                       |
| #93   | Saved projects and exports from before open                                                              | `src/saved-projects.test.ts`, and `e2e/project.spec.ts`, "opens what an earlier Studio saved in the browser and exported"                                                                                                                                                                                       |
| #93   | `structured-project.tsx` is deleted                                                                      | `git ls-files src/features/workflow/structured-project.tsx` prints nothing                                                                                                                                                                                                                                      |
| #94   | The legacy types, `insert` and `replacements` are gone from the SDK and features                         | `git grep -nwE 'StepEdit\|StreamEdit\|Connection\|Operation\|CanvasEditor\|RemotePicker\|CallAdapter\|replacements' -- sdk/src src/features ':!*.test.*'` finds only the two names that stay for other things, as [slice 12](#12-remove-the-legacy-surface) explains, and messages that start with "Connection" |
| #94   | `EvaluationAdapter` has no `patch`, `planConnection`, `operations` or `reconnect`                        | `git grep -nE '\b(patch\|planConnection\|operations\|reconnect)\b' -- sdk/src/session.ts` prints nothing                                                                                                                                                                                                        |
| #94   | A test fails if session property tests return                                                            | `session-shape.test.ts`, seen to fail with one put back in `outputs.tsx`                                                                                                                                                                                                                                        |
| #94   | No known difference, and only capability skips                                                           | `e2e/session.spec.ts`. The suite tries each skip and fails once it is possible                                                                                                                                                                                                                                  |
| #94   | The READMEs describe the interface and how to add a backend                                              | `sdk/README.md`, `README.md`, and the example that `src/number-session.test.tsx` runs                                                                                                                                                                                                                           |

The skips that remain:

| Interaction                          | Skipped on       | Because                                                     |
| ------------------------------------ | ---------------- | ----------------------------------------------------------- |
| 3. Start a call with a missing input | Bike, Structured | No component starts with a required input missing           |
| 6. Optional argument                 | Bike             | No component has one                                        |
| 11. Delete a card                    | Enso             | No `delete` capability (#81)                                |
| 12. Insert and bypass                | Enso             | No `insert` or `bypass` capability (#81)                    |
| 13. Break Code                       | Structured       | `code` is `none`                                            |
| 17. Save, export and open a file     | Enso             | No `files`                                                  |
| 18. Leave while a change runs        | Structured       | Every edit applies at once, so `pending` is never published |

## What remains after the epic

Carried by #81, which lists what the Enso backend needs:

- Enso cannot delete, insert, bypass or move a card, or set an input to a value without a call. It takes one
  command in an edit.
- An Enso project is temporary. It cannot be saved, exported or opened from a file.
- A step that fails rejects the whole edit on Enso. Diagnostics are only proven with a backend in a test.
- The Enso test double copies parts of the server by hand, and can drift from it. In the browser it offers no live
  choices and takes no files, so only `e2e/enso.spec.ts` covers those, on an engine. It does not simulate a rollback
  that fails, and its logs are always empty.

Fixed since, in #99:

- Leaving a changed argument for another control lost the focus on Bike and Enso, because the edit
  disables every control before the browser moves the focus. `CardArguments` now remembers the control
  that Tab, Shift+Tab or a click went to, on any card, and gives it the focus once the edit has ended,
  also after a refusal. It does not if something else has the focus or the user has clicked since.
  Keys that are pressed while the edit runs still go nowhere. Interaction 19 checks it on every project.
  If the edit replaced the control, it is found again by the label of its argument, on the same card only.
  A field that is clicked can come back with a selection that it had before. It was checked in Chromium,
  and on Enso with the test double only.

Without an issue. The reviewers think that these deserve one:

| Limit                                                                                                                                                                                                                                                                                                                       | From slice  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| The reason on a disabled **+** cannot be reached by a sighted user of the keyboard.                                                                                                                                                                                                                                         | 8           |
| If the DuckDB worker crashes during an edit on Bike, the edit never ends, and only a reload helps.                                                                                                                                                                                                                          | 10          |
| If the server of Enso has moved on, or its answer was lost, only reopening the project helps, because the page cannot fetch the newer version. This could go into #81.                                                                                                                                                      | 3, 6        |
| `capabilities.configure` is declared and never read, and the hooks that `sourceSession` needs are optional in the type of `EvaluationAdapter`.                                                                                                                                                                              | 12          |
| The question about reused names is a dialog of the browser.                                                                                                                                                                                                                                                                 | 9           |
| On Bike, a subscriber that edits during a notification makes later subscribers hear the newest state twice. On Enso, a connection that is lost while Code runs is announced twice. Nothing on screen shows either.                                                                                                          | 2, 3        |
| Three behaviours have not been checked in the browsers that they are about: the focus after a refusal when a menu heading is clicked (Safari), composed text (Chrome on Android), and a window switch that leaves a field open, which only unit tests cover. Focus after a refused connection was only checked in Chromium. | 6, 7, 9, 10 |

Without an issue, and smaller. Each needs one, or a decision to leave it:

| Limit                                                                                                                                                                                                                                                                                                                                                   | From slice |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| On Bike, submitting a text again while its first run is outstanding, after typing something else in between, answers `superseded` to the newest call. The first call then commits the text, and its `confirmRenames` decides. The editor never does this.                                                                                               | 2          |
| On Enso, for a few microtasks after a Code run lands, a `change()` from a promise continuation is announced as `conflict` and then corrected to `editing`. Typing cannot fall into that gap.                                                                                                                                                            | 3          |
| An Enso `create` needs a discovery without `search` for the same producer at the same revision first.                                                                                                                                                                                                                                                   | 3          |
| Whether Enso's server ever answers `unchanged` to identical Code is not proven. The double says that it does.                                                                                                                                                                                                                                           | 3          |
| `src/enso-engine.test.ts` retries discovery for up to 60 seconds, so a defect that clears itself in that time goes unseen.                                                                                                                                                                                                                              | 3          |
| An edit that Enso refused with an error reply that ends the session is called `unknown`, never the reverse.                                                                                                                                                                                                                                             | 5          |
| New live choices on Enso can be announced just after the graph that they belong to.                                                                                                                                                                                                                                                                     | 5          |
| A backend that accepts a second redo before the first has landed, against rule 2, can bring back a later edit before a call.                                                                                                                                                                                                                            | 5          |
| After Bike refused a connection while running it, choosing it again asks to start again, because the choice belongs to the revision before.                                                                                                                                                                                                             | 8          |
| The interaction suite does not check an edit whose menu was closed while it ran. Unit tests do.                                                                                                                                                                                                                                                         | 8          |
| The menu of an input can only be reached on Structured, so `sources` is checked by contract and unit tests on the other projects.                                                                                                                                                                                                                       | 8          |
| When only reopening resolves a conflict in Code, Escape removes the text for good. Local undo cannot bring it back. The status says to copy it first.                                                                                                                                                                                                   | 9          |
| "Live editing paused" also shows while Code is closed, with no control beside it.                                                                                                                                                                                                                                                                       | 9          |
| The Code status takes any diagnostic on a conflict to mean that Escape cannot clear it. That holds as long as a document cannot move under a draft in the app.                                                                                                                                                                                          | 10         |
| A message about storage names another tab even if something else changed it.                                                                                                                                                                                                                                                                            | 11         |
| The message about a refused switch can stay for up to 8 seconds after the change has finished.                                                                                                                                                                                                                                                          | 11         |
| The project dialogs can only speak of a running change or a Code draft that began after they opened, because their entries are disabled otherwise. Users will rarely see those texts.                                                                                                                                                                   | 12         |
| "Choose a station input file up to 2 MB." is a text about Bike in the shared project bar.                                                                                                                                                                                                                                                               | 12         |
| The contract suite checks rule 11 only for the edits that a fixture supplies and for one `create`. Delete, bypass, insert, move and connect follow it by the way the adapters are built, and nothing checks that.                                                                                                                                       | 12         |
| The Enso adapter is checked for rule 11 over the test double, whose `affected` is a hand copy of the server's. Interactions 1 and 2 on a real engine are the proof for the server.                                                                                                                                                                      | 12         |
| The guard on shared features reads text and not types. It refuses `in` for objects that have nothing to do with a session. Exempt are only `"member" in step`, `"result" in step`, and `in` on the plain names `window`, `navigator`, `event` and `nativeEvent`. It cannot see a session that was given another name before it is asked in another way. | 12         |
| The contract suite compares all of a node to decide whether a command changed it, and only its expression and inputs for the steps that a failure affects. A batch with a command that changes nothing, on a node whose controls are refreshed by the same edit, would therefore have to name that node, wrongly. No fixture does this.                 | 12         |
| The interaction suite only takes a backend that has wires.                                                                                                                                                                                                                                                                                              | 12         |

Recorded in a slice, and no longer true:

- An engine approved whatever mapping of names the text had (slice 2). Slice 9 fixed it.
- The session could end if Code finished just before another edit arrived (slice 6). Slice 9 closed the gap.
- Unfinished work on Bike was there on return, although the user had agreed to discard it (slice 6). Slice 10
  discards it.
- Choosing another project while something runs gave no feedback (slice 10). Slice 11 shows a message.
- The project dialogs spoke of a card edit when only Code was unfinished (slice 11). Slice 12 names Code.

By design, and not to be followed up: Bike cannot move its filter. Structured has no expressions, Code or results, and
applies every edit at once, so it never shows a stale result or a refused switch.

No question waits for the owner. On 25 December 2026 the owner approved, as built, the seven
behaviours that slices 8, 10 and 11 had built ahead of an answer:

- An inserted step takes the focus.
- The focus goes to **Add source** after a bypass on Bike.
- Every project starts with Code closed (row 14).
- Agreeing to leave drops calls that Redo could still return.
- The empty project in place of an unreadable Structured graph can be used without being saved.
- Bike holds back **Open Project** and **New Project** while a value is refused.
- Warnings about saving stand above the canvas.

## Risks

- **Two shapes at once.** Slices 6 to 9 carry both. Landing the interaction
  suite first makes a regression visible in the slice that causes it.
- **Focus and timing.** Awaiting local backends defers some updates by a
  microtask. Existing focus tests cover the known cases, including typing
  immediately after adding a source.
- **More Enso queries.** Highlighting during a drag adds one request per
  gesture. The server answers from memory, in under 30 ms in
  [slice 7](#7-pickers-and-wires). Inputs remain usable while the query is outstanding.
- **CI time.** A second production build and suite are added to a job with
  a 15-minute limit. [Slice 4](#4-interaction-suite-on-todays-ui) records the
  measured time.

## Room for later work

- **Protocol:** `SessionCore` is the seam. A versioned protocol replaces the
  inside of the Enso adapter only.
- **Typed values and widgets:** argument values pass through `CallActions`
  and `ComponentDescriptor`. Their type can widen without a new session
  method.
- **Execution:** `pending` and `results` are separate fields, so running a
  graph can later become its own action and status.

## Approved decisions

The owner approved this spec on 24 December 2026, with one change to the
draft: point 5.

1. **Approach A.** Approved.
2. **Visible changes.** Rows 1 to 10 of the table are approved as proposed.
   Row 1 reverses a tested Bike behaviour.
3. **Structured moves onto the shared project bar** (slice 11). Its Open and
   Export use the shared dialogs instead of acting immediately. It keeps its
   stricter storage protection.
4. **Enso delete, insert, bypass and move stay out of this feature.** The
   follow-up is #81.
5. **Changed name and expression text commits on Enter and on blur on every
   project, Enso included.** The draft kept Enter only for Enso. This is now
   row 11 of the table, delivered in slice 6.
   On the same day, after reviewing slice 6, the owner also approved rows 12 and 13.
6. **CI gains the `STUDIO_ENSO_CLIENT` build and a second browser project.**
   Otherwise Enso is not covered through the real menu.
7. **Tracking.** Epic #82, with sub-issues #83 (slice 1) to #94 (slice 12) in
   order.

Three contract rules were relaxed at the same time, so that a backend with its
own session and execution state can implement this contract later. No current
backend changes its behaviour.

- A failed `discover` does not have to end the session (rule 3).
- A Code conflict reported by a server may clear on discard, when the backend
  can supply the newer document. The contract does not distinguish it from a
  conflict caused in the page.
- A backend may commit an edit whose evaluation failed, with diagnostics
  (rules 4 and 8). A contract fixture declares which of the two its backend
  does.
