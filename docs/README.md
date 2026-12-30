# Documentation

| Page                                 | Contents                                                                                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| [Architecture](architecture.md)      | Goals, layers, contracts, decisions and known gaps.                                                      |
| [Studio HTTP protocol](protocol.md)  | The wire format between the browser and a remote engine.                                                 |
| [SDK](../sdk/README.md)              | The session interface, how to add a backend, and the reference for graphs, edits, discovery and results. |
| [User guide](user-guide.md)          | Walkthroughs for the built-in examples.                                                                  |
| [Local Enso projects](enso-local.md) | Setup, trusted editing and session behaviour for a local Enso engine.                                    |

## Design specs

Each spec was written before its work started. A spec records
the decision at that date. A draft records proposals only. Where a later spec changed a decision, the
table says so.

| Date       | Spec                                                                                      | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-18 | [First IDE](specs/2026-12-18-first-ide-design.md)                                         | Delivered. Written before the experiments, so it does not record the final technology choices. See [Architecture](architecture.md#decisions-on-record).                                                                                                                                                                                                                                                                                                                                           |
| 2026-12-20 | [Enso components](superpowers/specs/2026-12-20-enso-components-design.md)                 | Delivered.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-21 | [Shared Enso editing](superpowers/specs/2026-12-21-shared-enso-editing-design.md)         | Delivered. Its explicit Apply and Discard for Code were replaced by Live Enso Code.                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-21 | [Live Enso Code](superpowers/specs/2026-12-21-live-enso-code-design.md)                   | Delivered.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-21 | [Enso function inputs](superpowers/specs/2026-12-21-enso-function-inputs-design.md)       | Delivered. Its setup form was replaced by Inline argument widgets.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-21 | [Inline argument widgets](superpowers/specs/2026-12-21-inline-argument-widgets-design.md) | Mostly delivered. Its one canvas contract came with One session interface. Password binding is unavailable.                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-12-21 | [Theme dropdown](superpowers/specs/2026-12-21-theme-dropdown-design.md)                   | Delivered.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-23 | [One session interface](superpowers/specs/2026-12-23-studio-session-design.md)            | Delivered in twelve slices under #82. It ends with the evidence and with what is left.                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-24 | [Engine protocol version 1](superpowers/specs/2026-12-24-engine-protocol-design.md)       | Draft, awaiting the approval of Council and of the owner as a whole. Merging the document does not approve it. Nothing is built. The owner has answered 52 of its 53 decisions and questions, and the document follows the answers. One question is open, 53, about a write limit above an hour. The rules for opening, leaving and reconnecting are marked provisional, with three open points. Every slice that changes or settles one of these rules brings that to the owner as an amendment. |
| 2026-12-24 | [Typed argument values](superpowers/specs/2026-12-24-typed-values-design.md)              | Draft, awaiting the approval of Council and of the owner as a whole. Merging the document does not approve it. Nothing is built. The owner has answered its 29 decisions and the two questions that they raised, and the document follows the answers. No question is open. It also lists the two follow-up epics.                                                                                                                                                                                |

## Experiments

Three comparisons informed the first build. Each has a README with its
method and numbers. Run them with `pnpm compare:editing`,
`pnpm compare:graph` and `pnpm compare:runtime`. They are not part of
continuous integration.

| Experiment                                  | Compared                                                | Outcome                                               |
| ------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| [Editing](../experiments/editing/README.md) | Source-first and structure-first, CodeMirror and Monaco | CodeMirror, source-first                              |
| [Graph](../experiments/graph/README.md)     | HTML cards with SVG wires, React Flow                   | HTML and SVG                                          |
| [Runtime](../experiments/runtime/README.md) | A small evaluator, DuckDB-Wasm                          | Recommended the evaluator. The app ships DuckDB-Wasm. |

## Areas without a spec

These parts were designed in issues and pull requests. The
[architecture page](architecture.md) summarises them and should be the
place to extend.

- Graph layout and wire routing
- Bike project file format, versions 1 to 6
- Structured graph file format
- Browser persistence and locking between tabs
- Component browser ranking and favourites
- CSV and paste import limits
- Theme tokens
- The Studio HTTP protocol, now described in [protocol.md](protocol.md)
