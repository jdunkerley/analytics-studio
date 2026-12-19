# Analytics Studio

An early frontend for exploring analytics workflows. The app opens a
read-only example of 855 bike trips across four fictional stations. Try
folding an expression, hiding its result and opening Code or Logs below
the workflow. Everything runs in memory. No credentials or services are
required.

Select **Filtered bike trips · Editable** to open the CodeMirror draft.
Change `minimum = 200` to `minimum = 160` to preview three rows and a
total of 757 instead of 596. Apply commits the draft in memory. Discard
returns to the last applied source and results. Switching examples keeps
the draft. Reloading the page resets it.

Select a step name to highlight its expression in Code. Place the cursor
in an expression to select the corresponding card. After applying or
discarding a draft, use **Edit** on a card to rename it or change the
threshold. **Update** changes the declaration and its bound references
together. **Undo** and **Redo** travel through applied documents. CodeMirror
keeps local typing history until a document replacement or Discard.

The filter accepts a non-negative safe integer or a reference. Add a
second number such as `higher = 300` before the filter in Code and apply.
Use **Reconnect** to choose either number or a literal. Each change has
its own Undo. Activate an input label with Enter or a click to focus its
producer. Labels stay available when expressions and results are hidden.

The table and numbers can appear in any order before the filter. Numeric
IDs follow declaration order. Inserting a number before an existing one
or removing the first can move a name to a different ID. Review the
confirmation before applying that change. A literal needs no number card.
Narrow windows scroll horizontally to preserve
stream columns. In Code, update references when renaming. Other step IDs follow
operations across renames. Reusing another step's old name requires
confirmation before Apply. Comments and formatting outside edited ranges
are preserved.

The editable example loads DuckDB-Wasm on demand in a dedicated worker
(about 36 MB of Wasm before compression, requires Wasm exception handling).
The adapter retains the station table and recalculates only the threshold
and its downstream filter and sum. A formatting-only edit can reuse the
last calculation. Only a bound number reaches the prepared query.
The source text stays in the browser. Logs retain the latest evaluation
or diagnostic, even when Discard restores an earlier preview.
If a card update fails, the form keeps your input and displays the error.
Correct the value and retry, or cancel to leave the applied document unchanged.

While a draft is incomplete or pending, the last valid results are marked stale.

Each table shows up to 100 rows. Choose **Profile** to see missing and
distinct counts for all rows, plus minimum, maximum and mean for numeric
columns. Missing cells are excluded from distinct counts and numeric
statistics. Zero counts as a value. A dash means the statistic is
unavailable. Switching views leaves the workflow and results unchanged.

## Build from an empty canvas

In the editable example, choose **New** and **Start empty**. Unsaved work
can be downloaded, discarded or kept by cancelling. Choose **Add source**
and search for **Bike trips**. Press Tab, Enter and then **Apply step**.
Use **Add step** beside Logs for each remaining declaration.

1. Choose **Number**, keep the name `minimum` and enter 200.
2. Search for **Filter** from stations. Keep Trips and select minimum
   for `at_least`, or choose **Enter a literal** and type 200.
3. Choose **Sum** from busy. The result is 596. Toggle **Profile** on
   busy to see a mean of 298.

Every applied step has its own Undo. You can save and reopen intermediate
workflows. The bike adapter offers one table, up to two numbers before
the filter, one filter and a sum of its output. Only operations compatible
with the current steps appear in search.

## Save and reopen

In the editable example, apply or discard the Code draft and finish any
card edits first. Choose **Save project** and **Download project**. For
unsaved changes, check the browser completed the download before clicking
**Mark as saved**. To replace a workflow, choose **Open project**, select
the JSON file, then save your changes, discard them or cancel.

Bike trips files store source, IDs, names and bindings. Workflows with
a table, a number, a filter and a sum still use version 1. Partial
workflows and literal filters without a number declaration use version 2.
Open those files in a build that supports creating empty workflows.
Code literals and comments are visible in both modes. Keep sensitive text
out of the source. Workflow-only files omit input rows. The built-in
sample resolves by ID. **Include data** embeds all input rows in plain
text. Neither mode exports results, paths from file pickers, logs or undo
history. Opening validates the document and recalculates in a fresh session.

For a project using `input("Stations")`, reconnect omitted rows with a
UTF-8 JSON file such as `[["First", 12], ["Second", null]]`. This initial
adapter accepts up to 5,000 pairs of station text and a finite trip count
within the safe integer range or null. Files are limited to 2 MB each.
Pasting tables and importing CSV are separate upcoming features.

## Run locally

Use Node 24.15 or later in the 24.x line. The version in
[.node-version](.node-version) matches CI. From the repository root, run

```sh
npm install --global pnpm@12.29.0
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite.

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
