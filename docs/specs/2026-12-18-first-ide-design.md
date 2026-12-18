# First IDE experiments

The first desktop browser workflow starts on a blank canvas. Add the built-in
Bike trips table, a number, an inclusive filter and a sum. Inspect the Trips
profile at the filter. Both the graph and Code edit one document. Keep the
existing four-station example available throughout.

## Reference exercise

Run `pnpm --dir sdk test`. The SDK fixture evaluates a fixed sequence of
operations from a finite numeric argument. Its displayed source is illustrative.
Parsing, general bindings and stale-result rejection belong to later experiments.

| Minimum | Matching stations in source order    | Trips |
| ------: | ------------------------------------ | ----: |
|     200 | Riverside, Market Street             |   596 |
|     212 | Riverside, Market Street             |   596 |
|     160 | Riverside, Market Street, South Park |   757 |
|     300 | Riverside                            |   384 |
|     500 | None                                 |     0 |

At 200 the mean is 298. Change to 160 in Code, then 300 on the node.
Undo once to restore 757, save, close and reopen in a fresh context. Follow both inputs
by keyboard and edit again. The unfiltered stations table still totals 855. Compute over
all rows even when the preview is capped. Show profile coverage and an
unavailable mean for an empty column.

## Runtime feasibility

The owner selected **DuckDB-Wasm** for the comparison with the small
evaluator in #5. This decision selects the benchmark candidate only.
The application has no new runtime dependency.

### DuckDB-Wasm probe

In headless Chromium 160.0.8195.19, both the EH and MVP workers returned
596, 596, 757, 384 and 0. Use EH for this Chromium experiment. With
`SELECT Trip FROM stations`, EH pointed to the column and suggested
`Trips`. MVP returned `_setThrew is not defined` in this setup. Recheck
diagnostics when choosing a package version. Map generated SQL positions
back to workflow steps before presenting errors to users.

To reproduce, bundle the browser module from
[@duckdb/duckdb-wasm](https://github.com/duckdb/duckdb-wasm) version
`1.33.1-dev57.0` with Vite. Serve the matching worker and Wasm from
the same origin. The probe used Playwright route interception for local
assets. No backend or cross-origin isolation was needed.

1. Construct `AsyncDuckDB` with a `VoidLogger` and a dedicated worker
   loading `duckdb-browser-eh.worker.js` (773,223 bytes). Call
   `instantiate` with the URL of `duckdb-eh.wasm` (35,913,747 bytes)
   and await the connection from `connect()`. These raw sizes exclude
   the client module and Arrow. Repeat with both filenames using `mvp`.
2. Create the stations table as in the SQLite probe below, using DOUBLE
   for Trips. Prepare the same SELECT with the aggregate aliased as total.
   Call `query(minimum)` on the prepared statement for each threshold
   and read `result.get(0).total` from the Arrow table.
3. Run the misspelled query, capture the error and terminate the database.

The MIT-licensed package handles numeric, text and null inputs. Retain
the relevant distribution notices. Use one in-memory database per session,
adapter-generated SQL and bound values. Keep arbitrary SQL and external
reads out of the workflow. Worker termination loses session state. Measure
restart cost, cancellation and cold asset loading in #5.

### Other candidates considered

| Question                   | [sql.js 1.13.0](https://github.com/sql-js/sql.js/tree/v1.13.0)                          | Native JavaScript in a [dedicated worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) |
| -------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Browser and setup          | Ship JS and WebAssembly locally, initialise an in-memory database per session           | Ship a static worker with fixed operators, use the browser engine                                                             |
| Distribution and licence   | MIT wrapper, public-domain SQLite, retain package notices                               | No extra engine or runtime dependency to distribute                                                                           |
| Values                     | REAL, TEXT and NULL fit the exercise. Bind parameters and preserve row order explicitly | Numbers, strings, null and row arrays. Validate types before arithmetic                                                       |
| Diagnostics                | SQL errors need mapping from generated statements to steps                              | Exceptions need step context. Validate drafts before dispatch                                                                 |
| Isolation and cancellation | Keep SQL adapter-generated and the database inside a worker                             | Allow only known messages and operations. Never evaluate user text                                                            |

Both ran in headless Chromium 160.0.8195.19 without a backend. For either,
[terminating the worker](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate)
cancels outstanding work and loses worker state. Retain inputs outside it
for restart. Measure cancellation and startup separately in the comparison.

### Reproduce the feasibility checks

1. Unpack `sql.js@1.13.0` outside the project. In a Chromium dedicated worker
   load `dist/sql-wasm.js` (48,788 bytes) and pass the bytes of
   `dist/sql-wasm.wasm` (659,806 bytes) to `initSqlJs({ wasmBinary })`.
   These are raw file sizes. The probe supplied both assets from Playwright
   in memory, so production asset loading remains untested.
2. Create a new database and run the setup below. Prepare the SELECT once
   and call `getAsObject([minimum])` for each threshold in table order.
   The observed sums were 596, 596, 757, 384 and 0. COALESCE handles the
   empty set. Selecting Trip instead produced `no such column: Trip`
   without a workflow source range.

```sql
CREATE TABLE stations(Trips REAL);
INSERT INTO stations VALUES (384),(212),(161),(98);
SELECT coalesce(sum(Trips),0) FROM stations WHERE Trips >= ?;
```

3. Run this separate JavaScript worker with no library loaded. Send
   `[200, 212, 160, 300, 500]` via `worker.postMessage`. It returned
   the same five sums followed by function, object and undefined.
   Removing DOM access still leaves browser APIs exposed. The probe made
   no network or storage requests. A second fixed JavaScript implementation
   would also overlap heavily with the reference evaluator.

```js
onmessage = ({ data }) => {
	const totals = data.map((minimum) =>
		[384, 212, 161, 98].filter((n) => n >= minimum).reduce((a, b) => a + b, 0),
	);
	postMessage([totals, typeof fetch, typeof indexedDB, typeof document]);
};
```

## Decision gates

- Compare source edits with a graph projection against structured edits
  with source generation. Cross both with CodeMirror and Monaco. Replay
  comments, rename, reorder, invalid drafts, repair, folding, undo, redo
  and in-memory reload. Compare exact text, IDs, diagnostics, keyboard
  completion, accessibility, startup, bundle size and integration effort.
  Preserve unambiguous IDs, reject collisions and ask about ambiguous matches.
- Compare DuckDB-Wasm and the evaluator with full and
  incremental recalculation. Test a chain, a fork with an expensive unaffected
  sibling and a shared input edit. Fix hardware, data and warm-up. Report
  first result, warm median and p95, peak memory where available and step
  counts separately from rendering. Check every edit and undo against full
  results. Record unsupported combinations.
- Agree on a graph library before comparing it with HTML and SVG. Use
  identical automatic stream columns, two filter inputs and a shared
  parent. Measure endpoint drift, crossings, keyboard tracing and latency
  through folding, wrapping, resizing and preview changes.

Record owner decisions before adopting any candidate. Keep syntax and
rendering outside the SDK contracts.

## Delivery after the experiments

Apply a draft as one history entry. Keep text undo local, label previews,
preserve invalid text with a located diagnostic and mark old results stale.
Discard adds no history. Match replies by document, step, input snapshot
and fresh evaluation ID even after undo, redo, discard or open. Keep
selection and visibility outside history. Support compatible earlier
outputs or literals and reject cycles.

Save versioned editable content, adapter identity and step metadata.
Offer explicit inclusion of data or reconnection on open. Explain that
code literals remain visible. Omit paths, secrets, results, logs and
history. Resolve drafts and unsaved work before replacement. Failed or
cancelled opens preserve the current document.

Add a searchable function list and shared paste and CSV preview. Confirm
parser, dialect and limits before implementation. Defer arbitrary code,
remote execution, unattended writes, collaboration, loops, joins and plugins.
