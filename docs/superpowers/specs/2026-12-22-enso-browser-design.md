# Enso component browser and standalone Studio

## Intent and order

Make finding a component the first milestone for #50 and #53. Keep the
existing Studio shell, File and Edit menus, theme, Inspector, WorkflowCanvas,
StepView, Outputs, AddStep, ComponentBrowser and SDK editing services. The
Enso adapter owns language rules. No second browser or example catalogue.

## Browse

Open the same picker from + Source, a receiver + or a drop on empty canvas.
Show search above a category rail and a compact list. Put the receiver in
the header once. Each row shows the component name and a favourite control.
Show the highlighted entry's qualified name, receiver, signature, result
and documentation in one adjacent detail area, below the list at narrow
widths. Keep names readable when documentation is long. Support mouse,
touch, keyboard focus, arrow navigation, Enter and Escape with focus return.
Give overloads distinct accessible descriptions and stable identities.
Allow touch users to inspect ambiguous matches before committing.

Use Enso's ordered component groups and suggested ranks when available.
Show Suggested when ranked suggestions exist, All, Favourites and nonempty
groups. Keep ungrouped entries searchable and accessible in All. Do not
invent groups from module paths. Search all eligible groups by name,
alias or qualified path, ranking exact and prefix matches before fuzzy
matches. Allow spaces for underscores. Preserve the selected item's key
across filtering. Never choose an overload by display text alone.

## Live discovery

First extend shared SDK discovery descriptors with optional group identity,
label, order, aliases and suggested rank. Resolve these from the language
server's group metadata and suggestion annotations. Keep the versioned
suggestion index on the server and reuse its initial subscription, updates,
removals and gap recovery. Missing group data falls back to All and
Favourites. Distinguish loading, empty, disconnected and failed discovery.

Next search the full active project's suggestion index, including eligible
public entries outside current imports. Keep source and receiver contexts
distinct. Resolve inherited types, reexports, constructors, static methods,
module navigation and scoped functions where valid. Preview a File value
as its path, and only when the output type is File. Exclude private,
internal and out-of-scope locals. Use bounded, ranked results with access
to subsequent matches. Fetch detailed metadata for the highlighted entry
as needed. Discard late results on query, context, project or revision
change. Invalidate stale entries when the suggestion version changes.

Revalidate identity, visibility, receiver and revision at selection and
commit. Resolve needed imports with Enso source tooling and validate with
the engine. Insert imports and the call together in one undoable edit.
Explain ambiguous or unsupported insertions and leave source unchanged.
No automatic execution while browsing. Preserve existing trust checks,
incomplete cards, argument widgets, history and saved project handling.

## Standalone direction

Open Studio directly into Enso. Remove Bike and Structured examples from
the user-facing app and avoid starting DuckDB. Retain adapter test fixtures
separately. Show setup and retry when the engine is unavailable. Keep the
real engine and package the required Enso source tools independently so
running Studio does not require an IDE checkout. Keep credentials and
machine paths out of project data. No changes to execution permissions.
Subsequent widget work uses the same shared argument renderer and real
metadata, starting with numeric limits and selection controls.

## Acceptance

- Through Studio with real Enso, open source and Table browsers. Verify
  compact rows, group membership and order against engine metadata, search
  and favourites, keyboard and touch overload selection, and narrow layouts.
- Find an eligible component outside existing imports. Insert it, inspect
  Code and results, undo once, redo, save and reopen. Verify no unrelated
  changes and no duplicate import. Reject conflicts without partial writes.
- Exercise updates, removals, missing groups, a stream gap and project
  switches. Verify stale suggestions cannot be submitted and browsing
  does not run code. Check large result sets remain bounded and reachable.
- Start without an IDE checkout using packaged tools and an engine.
  Confirm no example chooser or DuckDB startup, and test missing engine
  recovery. Keep the shared SDK and adapter regression suites green.
