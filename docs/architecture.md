# Architecture

This page describes how Analytics Studio is built today and where the
current structure falls short of the product goals. It is a map for
contributors. Feature-level decisions live in the [design specs](README.md).

## Goals

Analytics Studio is a new interface for building analytics workflows with
capabilities similar to or better than the Enso IDE.

- **Backend independence.** The interface talks to an engine through a
  neutral contract. Enso is the first engine. A Python or C# engine must
  be able to replace it without interface changes.
- **Four ways to build.** The same workflow can be edited as a graph, as
  code, through chat and through a data explorer.
- **Live evaluation.** Results update as the workflow changes, and the
  user controls when outputs run.
- **Typed argument widgets** for boolean, integer, float, string, date,
  time, datetime, file, enum and array values. An expression editor
  comes later.
- **Visualisations on every node**, with a simple way to add new ones.
- **One implementation** of the shell, graph editor, cards and widgets,
  with one look and feel.

The [status table](#status-against-the-goals) records how far each goal
has been met.

## Layers

```text
┌───────────────────────────────────────────────────────────────┐
│ Shell            header, File and Edit menus, theme, slots    │
│ src/features/shell                                            │
├───────────────────────────────────────────────────────────────┤
│ Workflow         canvas, cards, ports, wires, component       │
│ src/features/    browser, argument widgets, Code, Logs,       │
│ workflow         Inspector                                    │
├───────────────────────────────────────────────────────────────┤
│ SDK              graph snapshot, edit commands, discovery,    │
│ sdk/src          results, sessions, drafts, incomplete calls  │
├──────────────────┬───────────────────┬────────────────────────┤
│ Bike adapter     │ Structured graph  │ Enso adapter           │
│ src/bike-*.ts    │ sdk/src/          │ src/enso-session.ts    │
│ DuckDB-Wasm      │ structured*.ts    │ src/projects.ts        │
│ worker           │ no execution      │ HTTP, same origin      │
└──────────────────┴───────────────────┴───────────┬────────────┘
                                                   │ /api/studio/*
                                       ┌───────────┴────────────┐
                                       │ Enso server            │
                                       │ server/enso            │
                                       │ Vite middleware        │
                                       └───────────┬────────────┘
                                                   │ JSON-RPC and Ydoc
                                       ┌───────────┴────────────┐
                                       │ Enso engine            │
                                       └────────────────────────┘
```

### Shell

[shell.tsx](../src/features/shell/shell.tsx) renders the header, the File
and Edit menus and the theme selector. File lists the providers from
[studio-providers.ts](../src/studio-providers.ts), and the shell treats
them all the same. A provider names its project and opens a session for it.
Feature code adds menu items through React context slots. A project that is
hidden behind another one gets no slots, so only the one on show appears in
the menus.

### Workflow

One canvas and one card component serve every backend. They read a
`StudioSession` and nothing else. What they show follows from its
capabilities, and
[session-shape.test.ts](../src/features/session-shape.test.ts) fails if
shared features test which kind of session they have, or name a backend.

| File                                                                    | Responsibility                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| [workspace.tsx](../src/features/workflow/workspace.tsx)                 | Opens, shows, hides and closes projects.                    |
| [open-project.ts](../src/features/workflow/open-project.ts)             | Opens a project with the work that the browser saved.       |
| [project-bar.tsx](../src/features/workflow/project-bar.tsx)             | Saves, exports and replaces a project through its `files`.  |
| [studio.ts](../src/features/workflow/studio.ts)                         | Follows the state of a `StudioSession`.                     |
| [workflow.tsx](../src/features/workflow/workflow.tsx)                   | Canvas host, Code and Logs drawer, status, leave question.  |
| [cards.ts](../src/features/workflow/cards.ts)                           | Joins nodes or steps with their results, for every project. |
| [inspector.tsx](../src/features/workflow/inspector.tsx)                 | One card in detail, with its last confirmed result.         |
| [use-code.ts](../src/features/workflow/use-code.ts)                     | Decides when Code is submitted, and what the status says.   |
| [workflow-canvas.tsx](../src/features/workflow/workflow-canvas.tsx)     | Card list, undo and redo, delete, empty state.              |
| [graph.tsx](../src/features/workflow/graph.tsx)                         | Layout rules, wire drawing, input ports.                    |
| [step-view.tsx](../src/features/workflow/step-view.tsx)                 | The card.                                                   |
| [step-edit.tsx](../src/features/workflow/step-edit.tsx)                 | Names and expressions edited in place.                      |
| [arguments.tsx](../src/features/workflow/arguments.tsx)                 | Argument widgets shown on a card.                           |
| [calls.ts](../src/features/workflow/calls.ts)                           | Subscribes the canvas to its incomplete calls in the SDK.   |
| [outputs.tsx](../src/features/workflow/outputs.tsx)                     | Output ports, drag to connect, connection choices.          |
| [add-step.tsx](../src/features/workflow/add-step.tsx)                   | Component picker, to add a card or insert one on a wire.    |
| [card-menu.tsx](../src/features/workflow/card-menu.tsx)                 | The menu of a card: Code, insert, bypass, move and delete.  |
| [input-menu.tsx](../src/features/workflow/input-menu.tsx)               | The menu of an input port: insert, swap and connect.        |
| [component-browser.tsx](../src/features/workflow/component-browser.tsx) | Search, categories and favourites.                          |
| [source-editor.tsx](../src/features/workflow/source-editor.tsx)         | CodeMirror editor.                                          |
| [data-table.tsx](../src/components/data-table.tsx)                      | Table preview and column profile.                           |

**Layout.** Positions are derived from the graph and never stored.
`streamLayout` in graph.tsx places each main stream top to bottom on a
CSS grid. Secondary sources sit just above their first use. Wires are SVG
paths measured from the rendered ports. The canvas scrolls and has no pan
or zoom.

**Leaving a project.** Choosing another project asks once if a card edit or
Code is unfinished, and agreeing discards it. The rule is the same for
every project. Nobody can leave while a change runs, and a message
says so. A project whose provider says that it `stays`, such as Bike or
Structured, is then hidden and keeps its session and undo history. An Enso
project closes, because its server opens one at a time.

**Files.** `ProjectBar` saves, exports and replaces every project that has
`files`. It writes under a browser lock, and only over text that this page
knows. Text that cannot be read stays until the user agrees to replace it.

**Code.** CodeMirror 6 with a small regular-expression tokeniser in
[syntax.ts](../src/features/workflow/syntax.ts). The Bike example applies
each valid edit as you type. The Enso example shows Code read-only unless
the development server was started on 127.0.0.1 with
`STUDIO_ENSO_EDIT=1`. With it, Studio sends a
debounced draft once the user has enabled live editing. One editor serves
both. The session says how long to wait after typing, holds the draft and
offers completions. Text that is still being composed with an input method
never runs. The drawer always shows the status while Code can be edited.

### SDK

The [SDK](../sdk/README.md) is framework-independent TypeScript. The
interface should depend on nothing else to talk to an engine.

| Module                                                          | Contract                                                                                              |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [graph.ts](../sdk/src/graph.ts)                                 | `GraphSnapshot`: nodes in dependency order, typed ports, bindings, capability flags.                  |
| [edits.ts](../sdk/src/edits.ts)                                 | `GraphEdit`: a batch of commands against a base revision, with preview and commit.                    |
| [discovery.ts](../sdk/src/discovery.ts)                         | `ComponentDescriptor`, argument metadata and contextual discovery.                                    |
| [arguments.ts](../sdk/src/arguments.ts)                         | Argument values, feeds from other outputs and connection targets.                                     |
| [incomplete-calls.ts](../sdk/src/incomplete-calls.ts)           | `IncompleteCalls`: cards that are not yet complete enough to run. Refreshes, queues and submits them. |
| [studio-session.ts](../sdk/src/studio-session.ts)               | `SessionCore`, which every backend implements, and `StudioSession`, which the interface gets.         |
| [create-studio-session.ts](../sdk/src/create-studio-session.ts) | `createStudioSession`: adds incomplete calls to a `SessionCore`, and one order for undo.              |
| [session-contract.ts](../sdk/src/session-contract.ts)           | The rules of a session as a test suite. Every adapter runs it.                                        |
| [source-session.ts](../sdk/src/source-session.ts)               | `sourceSession`: presents a `WorkflowSession` as a `SessionCore`.                                     |
| [results.ts](../sdk/src/results.ts)                             | `GraphResults`: one preview per output, scoped to a graph revision.                                   |
| [table.ts](../sdk/src/table.ts)                                 | `TablePreview`: up to 100 rows plus a profile for each column.                                        |
| [session.ts](../sdk/src/session.ts)                             | `WorkflowSession`: revisions, history and evaluation for a source-backed adapter.                     |
| [draft.ts](../sdk/src/draft.ts)                                 | `DraftSession`: Code drafts applied against the revision where editing began.                         |
| [structured.ts](../sdk/src/structured.ts)                       | `StructuredGraph`: a graph document with no source text and no execution.                             |

Three rules hold across the SDK.

1. **Revisions guard graph edits.** A `GraphEdit` names the graph ID and
   the revision it was planned against. A stale edit returns `conflict`.
   `WorkflowSession.edit(source)`, `undo()` and `redo()` take no base
   revision. The session orders those itself.
2. **Preview before commit.** A preview checks a whole batch without
   running it. A commit plans again and publishes one undo entry. A ready
   preview is not a promise. The Enso client only repeats some of the
   server's checks, so a commit can still be rejected.
3. **Late replies are ignored.** Results and discovery responses only
   decorate the revision that requested them.

### Backends

| Backend          | Where                                                                                                          | Source text | Execution               | Persistence                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------- | ------------------------------------------------------------------------------- |
| Example client   | [example.ts](../sdk/src/example.ts)                                                                            | Read-only   | None. A fixed snapshot  | None                                                                            |
| Bike adapter     | [bike-session.ts](../src/bike-session.ts) and siblings                                                         | Yes         | DuckDB-Wasm in a worker | Browser storage and JSON export                                                 |
| Structured graph | [structured.ts](../sdk/src/structured.ts), [structured-files.ts](../src/structured-files.ts)                   | No          | None                    | Browser storage and JSON export                                                 |
| Enso             | [enso-session.ts](../src/enso-session.ts), [projects.ts](../src/projects.ts) and [server/enso](../server/enso) | Yes         | Local Enso engine       | Disposable project. Last saved source for up to eight projects in server memory |

The example client backs the read-only **Bike trips** project. The Bike
adapter backs **Filtered bike trips**. It owns its source grammar, planner
and SQL, and recalculates only the steps downstream of a change.

The Enso server runs inside the Vite development and preview servers. It
starts one engine per project, parses modules with Enso's own syntax tree
and reads results through Enso's visualisation channel. The browser client
talks to it over the [Studio HTTP protocol](protocol.md).
[Local Enso projects](enso-local.md) covers setup and session behaviour.

### Add a backend or a screen

Implement `SessionCore` for the backend, check it with the contract suite,
and add a provider to
[studio-providers.ts](../src/studio-providers.ts) whose `open` returns
`createStudioSession(core)`. The project then appears under **File** and runs
on the shared canvas. Give the session `files` to make it saveable, and set
`stays` if it can remain loaded behind another project.
[How to add a backend](../sdk/README.md#how-to-add-a-backend) goes through
the steps, with a [complete example](../src/test/number-session.ts). The two Bike
projects come from the `WorkflowClient` that
[main.tsx](../src/main.tsx) injects.

Add a screen under `src/features` and wire it into `src/routes`. Running
Vite or building regenerates `src/routeTree.gen.ts`. Commit that file with
route changes so a clean checkout can type-check immediately.

## Data flow for an edit

1. A card, wire or menu builds a `GraphEdit` holding the current graph ID
   and revision.
2. Menus and wire gestures ask for a preview first, and show why an edit is
   not possible. A commit refuses whatever its preview refuses.
3. The backend commits. A source-backed adapter rewrites the source,
   evaluates it and, on success, publishes a new snapshot with the next
   revision.
4. Subscribers re-read the session. Cards show the previews attached to
   the new revision. Results that belong to an older revision are dropped.
   Results are marked stale, on cards and in the Inspector, while an edit or
   history step runs, while Code is a draft, or when the connection is lost.
5. If evaluation fails, the previous document stays in place. The Enso
   adapter restores the previous module, which can run it again.

Cards that are missing a required argument stay in `IncompleteCalls`.
They appear on the canvas but never reach the engine or the undo history
until they are complete.

## Decisions on record

| Decision                                                                                                                                                                           | Evidence                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| CodeMirror over Monaco. About a ninth of the JavaScript.                                                                                                                           | [experiments/editing](../experiments/editing/README.md)                                   |
| HTML cards with SVG wires over React Flow. Wires track ports on the first frame. Revisit for pan and zoom.                                                                         | [experiments/graph](../experiments/graph/README.md)                                       |
| DuckDB-Wasm with incremental recalculation for the Bike example. The experiment recommended a small evaluator, and no rationale for choosing DuckDB is recorded in the repository. | [experiments/runtime](../experiments/runtime/README.md)                                   |
| Positions are derived, never stored. Manual layout is deferred.                                                                                                                    | [Issue 36](https://github.com/jdunkerley/analytics-studio/issues/36) decision log         |
| A small command vocabulary with atomic batches.                                                                                                                                    | [SDK graph edits](../sdk/README.md#graph-edits)                                           |
| Base UI primitives through shadcn, added only when a control is missing.                                                                                                           | [Enso components](superpowers/specs/2026-12-20-enso-components-design.md)                 |
| A real engine session for discovery. No static catalogue.                                                                                                                          | Same spec                                                                                 |
| Code edits run live after a 400 ms pause once trusted.                                                                                                                             | [Live Enso Code](superpowers/specs/2026-12-21-live-enso-code-design.md)                   |
| Cards appear immediately and are configured in place.                                                                                                                              | [Inline argument widgets](superpowers/specs/2026-12-21-inline-argument-widgets-design.md) |

## Status against the goals

| Goal                 | State   | Detail                                                                                                                                                                                                                                                                                                        |
| -------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend independence | Partial | Every project reaches the interface through one session interface, and one contract suite and one interaction suite check them all. The graph, edit and discovery types are neutral. The Enso wire format is untyped, unversioned and carries Enso source ranges. Enso validation runs in the browser client. |
| Graph editing        | Partial | Add, connect, swap, insert, bypass, move, delete and rename exist, but each backend offers a subset. Move is Structured only, and a confirmed Enso card cannot be deleted, bypassed or moved, nor a step inserted before it. No free positioning, pan, zoom, multi-select, clipboard, grouping or comments.   |
| Code editing         | Partial | Live for Bike, and for Enso with trusted editing on. No Code view for Structured. No language grammar or inline diagnostics. Completion only appends whole Bike operations.                                                                                                                                   |
| Chat                 | Missing |                                                                                                                                                                                                                                                                                                               |
| Data explorer        | Missing | A table preview and column profile exist.                                                                                                                                                                                                                                                                     |
| Live evaluation      | Partial | Every committed edit evaluates. No pause, per-node control, progress or cancel. A failing node rejects the whole edit.                                                                                                                                                                                        |
| Output control       | Missing | No execution mode and no control over side effects.                                                                                                                                                                                                                                                           |
| Widgets              | Partial | Boolean, integer, float, string, date, time, datetime, enum choices and connections. Most kinds are only supplied by the Enso adapter with trusted editing on. Bike supplies integer and Structured supplies float. File and array are missing. Values travel as strings.                                     |
| Expression editor    | Later   | A single-line text field stands in.                                                                                                                                                                                                                                                                           |
| Visualisations       | Missing | Results are a table or a scalar chosen by a fixed branch. There is no registry.                                                                                                                                                                                                                               |
| One implementation   | Done    | One shell, host, canvas, card, widget, Inspector, project bar and set of menus for every project. A test keeps backends out of them.                                                                                                                                                                          |
| One look and feel    | Partial | Colour tokens cover light and dark. Controls mix Base UI, native selects, native dialogs and `details` menus.                                                                                                                                                                                                 |

## Known structural gaps

These are the changes that most affect the goals above. The
[session spec](superpowers/specs/2026-12-23-studio-session-design.md#what-remains-after-the-epic)
lists the smaller limits of the shared interface.

1. **Typed protocol.** The server is untyped JavaScript and the client
   reads responses without validation. The wire format needs a shared
   schema, a version and a structured error.
2. **Typed values.** Arguments are strings with reserved tokens such as
   `boolean:true`. Arrays, files and nested values need a typed value
   model.
3. **Execution state per node.** The contract has no way to say that one
   node failed, is running or carries warnings.
4. **Visualisation contract.** A node needs to offer several views, and a
   view needs to request its own data.
5. **Deployable engine service.** The Enso adapter only exists inside
   Vite and depends on a compiled Enso IDE checkout. Continuous
   integration covers its transport, ownership, cleanup and discovery
   logic. Tests that need the compiled IDE checkout or a real engine are
   skipped there, which includes source rewriting, rollback of failed
   edits and preview reading.
