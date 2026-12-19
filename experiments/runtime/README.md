# Runtime comparison for #5

**Recommendation for the first IDE** — Use the small evaluator with full
recalculation for the initial bounded workflow, pending owner approval.
It returned the first result in 12.4 ms. The local chain and simple fork took
under 1.5 ms at p95. For the costly fork, incremental evaluation brought the
local median down from 4.1 to 0.1 ms and DuckDB from 11.7 to 1.1 ms.
Revisit caching when expensive independent operators enter the product.
DuckDB-Wasm provides richer SQL diagnostics and could
cover more operations later. This experiment tests only numeric aggregates.
Neither adapter is in the app bundle.

## Reproduce

Run `pnpm compare:runtime --repeat-each=3` after installing the workspace and Playwright
Chromium. This separate Playwright suite builds the experiment with Vite.
Playwright writes artifacts under `experiments/runtime/test-results`.
Each test prints a JSON report and attaches it to the test result.
The repository's required checks do not run this benchmark.

The following is the first of three local production-preview runs on an AMD Ryzen AI Max+
395, Windows, headless Chromium 160.0.8195.19, one Playwright worker.
Each pairing uses a fresh context with HTTP caching disabled by routing.
OS and browser process caches can still be warm. Do not use the figures
as CI thresholds.

| Engine and policy  | First result |      Chain |       Fork |  Costly fork | Shared source | Restart | Max timer gap |
| ------------------ | -----------: | ---------: | ---------: | -----------: | ------------: | ------: | ------------: |
| Local full         |         12.4 | 0.40 / 0.7 | 0.60 / 1.3 |   4.10 / 6.1 |    0.60 / 1.3 |     8.6 |           6.8 |
| Local incremental  |         11.7 | 0.10 / 0.2 | 0.10 / 0.2 |   0.10 / 0.2 |    0.60 / 1.3 |     9.0 |           5.5 |
| DuckDB full        |        970.2 | 4.30 / 4.9 | 4.45 / 6.7 | 11.70 / 12.8 |    3.60 / 4.5 |   952.6 |           6.8 |
| DuckDB incremental |        954.5 | 1.15 / 1.4 | 1.20 / 1.7 |   1.10 / 1.5 |    5.00 / 6.6 |  1075.1 |           6.4 |

The range of the three forward-edit medians for each scenario was as follows.

| Engine and policy  |     Chain |      Fork | Costly fork | Shared source |
| ------------------ | --------: | --------: | ----------: | ------------: |
| Local full         | 0.40–0.60 | 0.60–0.60 |   4.05–4.30 |     0.60–0.75 |
| Local incremental  | 0.10–0.10 | 0.10–0.10 |   0.10–0.10 |     0.60–0.90 |
| DuckDB full        | 4.05–4.30 | 4.15–4.50 | 11.55–11.70 |     3.60–3.70 |
| DuckDB incremental | 1.15–1.20 | 1.10–1.20 |   1.00–1.10 |     4.30–5.00 |

Values near 0.1 ms approach the browser timer resolution. Small differences
between runs should be treated cautiously. The shared edit invalidates both
branches and shows no consistent benefit from incremental evaluation.

All values are milliseconds. Each scenario reports median / nearest-rank p95
for 20 forward edits after three warm-up edit and undo pairs. Undo results are
checked separately and omitted from the timings. Warm time includes
worker messaging, adapter setup per query and the result read. It excludes
the shared invalidation logic, correctness checks and rendering. No UI
renders during the measurement. A 5 ms interval on the main thread samples
timer jitter across scenarios including setup. It cannot establish UI latency.
First result includes the dynamic
import, worker startup and four-row evaluation. Restart begins after
terminating the original worker. The JS module stays loaded, but both
DuckDB starts fetch the worker and Wasm without HTTP caching. A cached
restart was not measured.

## Work performed

Each adapter accepts the same fixed operation inputs. The small worker uses
a Float64Array and the DuckDB EH worker uses a DOUBLE column with prepared
scalar parameters. Both fuse the filter, count and sum. First check thresholds 200,
212, 160, 300 and 500 against the four stations. For the timed cases,
repeat the four values 25,000 times. Verify count, sum and any sibling
result against a fresh calculation over the four values scaled by the
repeat count after every edit and undo. Undo restores the original inputs.

- **Chain** changes the scalar from 200 to 160.
- **Fork** makes the same edit with an independent sum of squares over all
  100,000 rows. This adds a full scan each time it runs.
- **Costly fork** replaces the independent aggregate with the sum of
  squared distances from each value to 64 candidates (0 through 63).
  This requires 6.4 million pairs. The reference uses the expanded
  quadratic with sums of 2,016 and 85,344 for candidates and their squares.
- **Shared source** changes Riverside from 384 to 100 in every repetition,
  invalidating both branches. The threshold stays at 200.

For 20 measured forward edits, the driver checks these logical execution
counts for both engines. The full policy rebuilds the table on every edit.
Incremental evaluation retains unchanged inputs and aggregate results.
These are scheduled operations, not internal SQL operator counts.

| Policy and scenario              | Build table | Update threshold input | Filter | Sum | Sibling |
| -------------------------------- | ----------: | ---------------------: | -----: | --: | ------: |
| Full chain                       |          20 |                     20 |     20 |  20 |       0 |
| Full either fork or shared       |          20 |                     20 |     20 |  20 |      20 |
| Incremental chain or either fork |           0 |                     20 |     20 |  20 |       0 |
| Incremental shared               |          20 |                      0 |     20 |  20 |      20 |

## Costs and boundaries

The driver matches observed asset requests to raw build files. Excluding
the common entry, local JS and worker totalled 931 bytes. DuckDB JS,
worker and Wasm totalled 36,880,039 bytes. These figures exclude compression
and repeat downloads. Playwright did not expose reliable worker transfer
sizes. Chromium denied page-wide memory measurement. The local input buffer
held 800,000 bytes and DuckDB reported 1,067,008 bytes via duckdb_memory()
after each setup. These cover different allocations. Neither measures peak
process memory, Wasm capacity or transient allocations.

The DuckDB-Wasm development build (1.33.1-dev57.0) matches the EH probe
in #3. Remove the development dependency when retiring the experiment
if the product uses the small evaluator.

Both workers generate rows internally. The test excludes input transfer
and file parsing. DuckDB prepares, binds and closes a statement for each
filter, even when the threshold is unchanged. Reusing statements could
reduce its overhead. The local adapter supports sequential requests only.

A filter using Trip instead of Trips triggers the local worker's simple
column check. DuckDB reports the missing name in the WHERE clause and
suggests Trips. Neither maps the error back to authored text.

After dispatching the costly sibling against an existing table, the driver
immediately closes the session. It requires the pending evaluation
to reject with AbortError, counts both worker closures and checks 596
after reopening. This tests caller cancellation and worker disposal.
It does not establish when an engine started or interrupted an operator.

The driver uses numeric inputs and a fixed plan. It never parses project
files or evaluates supplied code, so source fidelity is outside this test.
Arbitrary expressions, joins and user SQL are unsupported. Playwright
rejects off-origin requests and observed none. Workers still have access
to browser APIs. Production opening must validate the document and supported
operations before dispatch, bind data separately and require explicit
permission for local inputs. Keep network and file access out of the plan.
