# Dynamic Enso widgets in Studio

## Goal

Build a CSV lookup and filter entirely on the graph, starting with an empty editable Enso project. No Code panel, typed expressions, absolute paths or repurposed example cards. Keep Studio’s File flow, WorkflowCanvas, AddStep, ComponentBrowser, CardArguments, ArgumentWidget, wire targets, history and Inspector. No separate catalogue, file-import app or per-method UI. This extends the shared inline-widget and browser designs.

## Selection and insertion

Resolve public suggestions against the current project with Enso source tooling, including type and module reexports. Recheck identity, scope, overload, receiver and revision on submission. Insert the minimal required import and completed call together as one undoable edit. A required argument can be missing on a draft. Browsing never inserts, executes the proposed call or grants execution permission. Explain real ambiguity, unsupported syntax and read-only permissions specifically. Preserve the restricted allowlist. Do not expose an unverified write by dropping an unavailable flag.

## Discovery contract

Extend the SDK discovery service with an optional widget query and typed answers. Identify the project, graph revision, exact method, receiver or static subject, call or draft, parameter identities, dependency expression IDs and search. Resolve those identities from current server data. Keep Enso syntax, UUID lookup and serialization in the adapter. Use the existing session and visualization transport. Prefer Standard.Base.Metadata.Widget_Query.resolve_call when supported, otherwise use Standard.Visualization.Widgets.get_widget_json on compatible engines. Newer engines send column pickers with one shared list of each table's columns. Expand them into ordinary choices in the adapter, and fall back to text when a table is missing. Older engines mark arguments that accept a File as plain text, so offer a file chooser there from the declared type. Remember confirmed support for the session. Recheck while libraries load and report temporary unavailability during a suggestion reload. Never interpret arbitrary client strings as visualization code. Preserve execution consent, ownership checks and read-only mode.

Ask for the selected call’s widgets, including before its required inputs are complete. Use real subject values, type defaults and dependency values where available. Keep pending choices on the draft. Resolve static and nested constructor annotations in the applicable context. Do not create temporary user-visible nodes or execute an incomplete call to obtain widgets. If context is missing, show what input is needed and retry when it arrives.

Normalize labels, display rules, defaults, choice identities, nested parameter editors, vector items, column choices, search support, file constraints and resolver messages. Merge with stable SDK argument and port identities. Preserve feed connections and distinguish omission, false, zero and empty text. Retain unknown existing values. Treat labels as text. Validate emitted values through adapter tooling and the engine.

Refresh on receiver recomputation, changed dependency expression, value or schema, and debounced search. Use declared dependencies where available and conservative invalidation on older engines. Cache only static answers by exact method and suggestion generation. Cancel subscriptions on removal, project change and close. Ignore late results for old revisions, calls, dependencies and search terms. Avoid refresh loops from visualization events. Failures are bounded and local to the argument. Offer retry and a supported basic editor when possible. A missing resolver must never present invented choices.

## Shared controls and files

Render metadata through the existing shared argument renderer for new and confirmed cards. First support file browse, searchable single and multiple choice, column names, nested constructors, list editing and typed scalar values needed by the workflow. Keep keyboard, pointer, touch, Escape, focus return and accessible labels. Display human labels and commit native values. Refresh the right-side join keys when the lookup changes and filter operators and operands when the selected column changes. Flag obsolete selections without changing confirmed code.

Use the native browser file chooser. Copy only explicitly selected files into project-owned data, using server-generated safe names and project-relative references. Show the original filename and allow replacement. Preserve filenames with spaces and quotes, handle collisions without overwriting, enforce size and format limits and report errors before changing the graph. Do not expose arbitrary server paths. Associate files with the owning project, retain files referenced by saved history, discard abandoned uploads and include referenced data when reopening. Cancel or failed evaluation leaves the existing card and file intact. Never upload to an external service. Direct links to mutable originals and directory browsing are outside this slice.

## Acceptance

1. In Studio with a real editable Enso session, use Add source twice to pick Data.read and choose orders.csv and products.csv. Verify five orders and three products, with no typed paths. Confirm any import is inserted once.
2. Add Join from orders, connect products and choose SKU on both sides. Verify all five orders acquire product names. Change the lookup schema and verify the available right keys refresh.
3. Add Filter from the joined table, choose Units, Greater and 10. Verify Coffee 12, Cocoa 18 and Tea 15. Change the threshold and undo and redo. Verify wires, widgets, data and imports after save and reopen.
4. Test notification updates, stale replies, unavailable engines, retry, cancelled file selection, replacement, duplicate filenames, invalid inputs and denied execution. Verify both protocols with adapter fixtures and record real-engine coverage separately. Prove a metadata change alters controls without adding UI branches. Preserve the existing SDK and shared browser tests.
5. Record the graph-only flow from the normal Studio entry point. Full Inspector documentation, cloud storage and unrelated widget families are separate work.
