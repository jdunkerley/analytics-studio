# Analytics Studio

A browser interface for building analytics workflows as a graph, as code
or both at once. The aim is an editor with capabilities similar to or
better than the Enso IDE, on a contract that lets the engine behind it
be replaced.

This is an early build. It ships three example projects and an optional
connection to a local Enso engine.

## Goals

- **Any engine.** The interface talks to a backend through the
  [SDK](sdk/README.md). Enso is the first engine. Python and C# engines
  should fit the same contract.
- **Four ways to build.** Graph, code, chat and a data explorer over one
  workflow.
- **Live evaluation** with control over when outputs run.
- **Widgets for every main data type.** Boolean, integer, float, string,
  date, time, datetime, file, enum and array.
- **Visualisations on every node** that are easy to extend.
- **One implementation** of the shell, graph editor, cards and widgets,
  with one look and feel.

### Where it stands

| Area                | Today                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Graph               | Add, connect, swap, insert, bypass, move, delete and rename with undo. Each backend offers a subset. Automatic layout.                                                                |
| Code                | CodeMirror editor linked to the graph. Live for the Bike example, and for Enso when trusted editing is on.                                                                            |
| Chat, data explorer | Not started.                                                                                                                                                                          |
| Evaluation          | Every committed edit evaluates. No pause, progress, cancel or output control yet.                                                                                                     |
| Widgets             | Boolean, integer, float, string, date, time, datetime, choices and connections. Which ones appear depends on the backend. File and array are missing.                                 |
| Visualisations      | Table preview with a column profile, and scalar values.                                                                                                                               |
| Engines             | DuckDB-Wasm in the browser, a structured graph with no execution, and a local Enso engine. Each one reaches the interface as the same kind of session, checked by one contract suite. |

[Architecture](docs/architecture.md) explains the structure, the
decisions behind it and the gaps against each goal.

## Run locally

Use Node 24.15 or later in the 24.x line. The version in
[.node-version](.node-version) matches CI. From the repository root, run

```sh
npm install --global pnpm@12.29.0
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite. No credentials or services are
required.

## Try it

Choose a project from **File**. The header also holds **Edit** for Undo
and Redo and the theme selector. If a card edit or Code is unfinished,
Studio asks before it opens another project.

| Project                 | What it shows                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Bike trips**          | A read-only snapshot of 855 trips across four fictional stations. Fold cards, open Code and Logs.                             |
| **Filtered bike trips** | The same data with a threshold, a filter and a total of 596, editable in the graph and in Code. Runs DuckDB-Wasm in a worker. |
| **Structured graph**    | A graph with tables, filters and joins and no code or execution. The Inspector shows a card's type and inputs.                |
| **Enso tables**         | A disposable project on a local Enso engine. Appears only when the engine is configured.                                      |
| **Blank Enso project**  | The same with no cards to start. Appears only when editing is enabled on the local server.                                    |

A first tour of **Filtered bike trips**:

1. Open **Code** below the canvas and change `minimum = 200` to
   `minimum = 160`. The filtered total changes from 596 to 757.
2. Choose the **+** below a table to browse compatible components. Search
   by name or alias, such as `total`.
3. Drag an output **+** onto a highlighted input to connect it, then
   confirm the change.
4. Select a card and press **Delete**. **Edit → Undo** restores it with
   its connections.
5. Open **Profile** on a table to see missing and distinct counts and
   numeric ranges.

The [user guide](docs/user-guide.md) covers each example in detail,
including building from an empty canvas, branching, importing CSV or
pasted tables, and saving and exporting projects.

### Use a local Enso engine

Set `ENSO_BIN` to a trusted Enso engine executable and `ENSO_IDE_ROOT` to
a compiled Enso IDE checkout, then run `pnpm dev --host 127.0.0.1`.
**Enso tables** appears under **File**. By default only two table
operations accept edits.

Setting `STUDIO_ENSO_EDIT=1` as well lets the local server run any Enso
code sent to it, with your account's file and network permissions. The
server does not check who sent it, so another program on the same machine
can use it too. Only do this on a machine you trust, and read
[Local Enso projects](docs/enso-local.md) first. It covers setup, the
security model, session limits and cleanup.

## Project structure

| Location                                                                       | Responsibility                                                                                                            |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| [sdk](sdk/README.md)                                                           | Framework-independent contracts for graphs, edits, discovery, results and sessions, and the suite that checks an adapter. |
| [src/features/shell](src/features/shell)                                       | Header, File and Edit menus, theme and project selection.                                                                 |
| [src/features/workflow](src/features/workflow)                                 | Canvas, cards, wires, component browser, argument widgets, Code and Inspector.                                            |
| [src/components](src/components), [src/ui](src/ui)                             | Shared views and Base UI controls. [styles.css](src/styles.css) holds the theme tokens.                                   |
| [src/bike-\*.ts](src/bike-session.ts)                                          | The Bike adapter. Source grammar, edit planner, DuckDB queries and project files.                                         |
| [src/structured-files.ts](src/structured-files.ts)                             | Opens, saves and exports a structured graph.                                                                              |
| [src/studio-providers.ts](src/studio-providers.ts)                             | The entries of the File menu. Each one opens a session.                                                                   |
| [src/projects.ts](src/projects.ts), [src/enso-session.ts](src/enso-session.ts) | Browser client for a remote engine, and the session that presents it.                                                     |
| [server/enso](server/enso)                                                     | Enso adapter. Runs inside the Vite development and preview servers.                                                       |
| [src/routes](src/routes)                                                       | TanStack file routes. Commit `src/routeTree.gen.ts` with route changes.                                                   |
| [e2e](e2e)                                                                     | Playwright tests against the production bundle.                                                                           |
| [experiments](experiments)                                                     | The editor, graph and runtime comparisons behind the first build.                                                         |
| [docs](docs/README.md)                                                         | Architecture, protocol, guides and design specs.                                                                          |

The app and SDK share workspace tooling and disable registry publishing.
The SDK exports TypeScript source for the app build.

## Add a backend

The canvas, cards, menus, Code and project dialogs are the same for every
engine. They work on one interface, `StudioSession`, and show what its
capabilities allow. To add an engine, implement `SessionCore` in an adapter,
run the contract suite on it and register a provider in
[src/studio-providers.ts](src/studio-providers.ts).
[How to add a backend](sdk/README.md#how-to-add-a-backend) goes through each
step with a complete example, and
[Architecture](docs/architecture.md#add-a-backend-or-a-screen) shows where
it fits.

## Documentation

- [Architecture](docs/architecture.md)
- [Studio HTTP protocol](docs/protocol.md)
- [SDK](sdk/README.md)
- [User guide](docs/user-guide.md)
- [Local Enso projects](docs/enso-local.md)
- [Design specs and experiments](docs/README.md)

## Verify changes

Start [Council review](.agents/skills/council/SKILL.md) and open the pull request while review runs.
It includes a review brief you can use with or without a skill runner.

```sh
pnpm verify
pnpm exec playwright install --only-shell chromium
pnpm e2e
```

`pnpm verify` runs Biome, TypeScript, the SDK and app tests in Vitest,
the server tests in Node's test runner and the production build.
`pnpm e2e` builds from the current source, starts temporary previews on
ports 4173 and 4175 and closes them after the test. The second one is built
with `STUDIO_ENSO_CLIENT=1`, which lists **Enso tables** without a server so
that a test double can answer for it. A build into any other folder fails with
that variable set.
With `ENSO_BIN`, `ENSO_IDE_ROOT` and `STUDIO_ENSO_EDIT=1` all set, it uses the
development server on 127.0.0.1 instead, one test at a time, so the Enso editing
scenarios and the shared interactions run against the engine. The restricted
Enso scenario needs `ENSO_BIN` and `ENSO_IDE_ROOT` with the editing switch unset.
Tests that need an engine or the IDE checkout report skips when their variables
are missing, including in CI.
After editing, use `pnpm format` to apply Biome's formatting and safe
fixes.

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
