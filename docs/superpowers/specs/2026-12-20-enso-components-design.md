# Enso components in Studio

## Goal

Use real Enso components to expose gaps in Studio's graph SDK and existing editing experience. A user opens an Enso project from File, selects a table output and uses the same + control to discover, configure and execute a method.

## Decisions for review

Use a persistent Enso language server session behind a Studio adapter. A static catalogue would miss inferred types and changes in the project. Direct language server calls from controls would couple Studio to one backend. Keep the protocol, source translation and suggestion identity mapping in the adapter.

## Shared experience

Build on the reviewed shared canvas and applied result views. Use Studio's normal entry point, shell, project name, File and Edit menus, right-aligned theme control, workspace, WorkflowCanvas, StepView, Outputs, AddStep, ComponentBrowser, inline editor and Inspector. Keep + Source at the top of a new column and connectors on card edges. Extend these controls in place. No second application, toolbar, picker, results panel or hardcoded component list.

## Shared UI primitives

Keep React, Tailwind 4, Base UI and Lucide. Configure shadcn with the base-nova
preset, CSS variables in src/styles.css, the @/ui alias for primitives,
@/components for shared compositions and @/lib/utils for class merging.
Keep workflow-specific behaviour in the existing workflow controls.

Check the existing stack first. When a missing primitive is needed, preview
the changes with `pnpm dlx shadcn@latest add <component> --dry-run`, then
use the same command without --dry-run. Review the source, dependencies
and style changes. Adapt the primitive to Studio's existing theme tokens
once and share it. Never overwrite local changes on update. Review the CLI
diff first. Avoid bulk imports, a second icon set or a second primitive library.

Use a missing control in the existing component browser as the first trial,
such as a tooltip for a suggestion's qualified name. Keep the information
accessible by keyboard and touch. Do not replace the browser or introduce
a different toolbar. Direct Base UI composition remains an option where
shadcn has no suitable component. Adding Radix or another complete kit
would duplicate dependencies and require retesting interactions.

## Data flow and failure handling

1. Open a disposable local Enso project with a two-column table through File. Keep the backend local and scope writes to the opened project. Use the existing Enso project, language server and source editing libraries where available. No arbitrary browser-supplied command execution.
2. Subscribe to suggestion updates before loading the versioned snapshot. Apply updates in order and resynchronise on gaps. Combine inferred receiver types with in-scope suggestions. Distinguish same-name methods by qualified identity. Preserve documentation, parameter types, choices and defaults. Treat a missing-argument sentinel as required.
3. Await SDK discovery in the shared picker. Display loading, empty and error states separately. Discard late responses after the user changes project, revision or target. Bind a selected suggestion to a stable operation key and revalidate it on commit.
4. Use existing SDK preview and commit commands. Apply edits through Enso source tooling, preserve unrelated code and track expression identity through evaluation. Show only results for the active graph and revision. Reject stale edits, explain failures and preserve the draft. On disconnect, mark results stale and require resynchronisation before editing.
5. Reuse project history and save semantics. Reopen the saved project and confirm edits persist. Leave unrelated projects untouched.

## Acceptance

- Compare the picker with the live server for a Table and an Integer. A project-defined method appears after an update without changing Studio code. Switching projects removes it.
- Discover Table.take, supply an integer and then try its default. Apply row_count to the output and verify results against Enso. Inspect filter's required column, typed choices and defaults. Unsupported argument editors must explain the limitation before submission.
- Test stale responses, lost connections, invalid arguments, undo, redo and reopening. Verify the same toolbar, keyboard controls, node edges, Inspector and themes on desktop and narrow screens across backends.
- Record SDK and UI gaps with reproducible examples and decisions. Check Bike and Structured workflows for regressions.
- Verify one shared primitive implementation, no duplicate UI dependency, visible focus and unchanged toolbar layout in both themes. Review screenshots for each backend.

## Out of scope

Installing Enso libraries, cloud access, a separate IDE, and support for every Enso value editor in the first slice.
