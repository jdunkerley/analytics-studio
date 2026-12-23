# Edit Enso workflows in the shared Studio workspace

## Goal and scope

Extend the local Enso sample from #50 so a user can add an independent
source, rename a binding, change a card expression and edit the same
workflow in Code. A name means a step binding. The File menu's sample
title stays fixed. Keep the disposable project and same-page reopen
semantics. Arbitrary project paths, permanent file management, a second
IDE and support for every Enso expression or result type are out of scope.

## Shared controls and SDK

Use the existing shell, File and Edit menus, Workflow, WorkflowCanvas,
StepView, StepEdit, AddStep, ComponentBrowser, CodeMirror SourceEditor,
ports, wires and Inspector. Preserve the toolbar and theme control.
The existing editor assumes a local WorkflowSession and the remote
picker currently owns history. Expose a shared SDK editing interface with
observable state and optional graph, discovery, source draft and history
capabilities. Adapt the existing sessions to it. Keep one rendering path
and one set of controls. Do not enable unsupported actions by passing a
dummy local session. Explain unavailable actions in context.

Reuse GraphEditor preview and commit, GraphCommand rename, setExpression
and create without a producer, and revision-scoped discovery. Make draft,
apply, discard, undo and redo work with asynchronous adapters. Preserve
Bike's existing edit timing and Structured's lack of source. Keep
Enso syntax, validation and translation in its adapter.

## Execution boundary

Keep #55's read-only mode and the existing limited operations available
without enabling free-form execution. For the editable development build,
require a separate explicit server opt-in for running user-authored Enso
expressions and module text. Show a visible warning before first execution
in the session, including before reopening potentially saved user code.
Wait for execution completion and a typed final value before publishing
the reopened workflow. Never retry saved code automatically on a slow start.
If the project cannot reopen, show the last Code the server saved as
read-only text without running it. Fall back to the last Code confirmed in
the page when the server cannot supply it.
Enso code may access files or the network with the engine
user's permissions. A disposable project is not a sandbox. Never enable
this on a shared host or in the ordinary preview build. Preserve same-origin,
loopback, owner, project, body-size and revision checks on every write.
Reject encoded edit requests above 64 KiB before upload and retain the
draft for correction. Enforce the same byte limit on the server.
The server opt-in authorises execution for all eligible local clients,
meaning those that pass the loopback, same-origin and session checks.
Studio's prompts prevent accidental execution by its user and are not
verified by the server. Document the file and network exposure beside the
opt-in. A server-verified confirmation is out of scope for local development.
Never accept executable paths, shell commands or project paths from the UI.
Reject unsupported modes on the server even if the UI is bypassed.

## Behaviour and data flow

1. Show + Source in the existing new-column position. Discover constructors
   and static operations from the live project's in-scope Enso suggestions.
   Support a real Table.new source using the shared argument form. Explain
   unsupported signatures before submission. Keep receiver + discovery.
2. Use the existing name and expression controls. Rename a binding and
   its resolved references together, preserving comments, strings and
   unrelated bindings. Reject collisions and ambiguous references.
   Validate and edit through Enso tooling. Preserve expression IDs across
   unambiguous edits and update downstream wires and results.
3. In Code, edit the module in the existing editor. Hide engine metadata.
   Typing changes a draft only. Explicit Apply executes the draft and
   Discard restores confirmed text. Keep selection linked to cards for
   mapped ranges. Warn on leaving with an unapplied draft.
4. Revalidate project and base revision before each write. Use the existing
   Enso source transaction, evaluation, verified rollback and checkpoint.
   Publish source, graph, diagnostics, previews and history together for
   the confirmed revision. One successful edit is one undo step across
   both views. Disable conflicting writes while pending.
5. Keep rejected drafts and explain errors. For unsupported graph shapes,
   reject before executing where detectable. Never silently omit code or
   show stale results as current. On uncertain rollback or disconnect,
   mark results stale and prevent writes until resynchronised. Undo restores
   workflow text and results only. External effects cannot be undone.
   Tell the user that restoring after a failed edit may run the previous
   module again and repeat its external effects.

## Acceptance

- In Studio's File menu open Enso tables, rename trips to rides and confirm
  count still returns 4. Verify comments and strings remain unchanged.
- Add a second table from + Source, change an existing take expression
  from 2 to 3 and verify its downstream row_count and Inspector show 3.
  Apply an edit in Code and verify the matching card, wires and previews.
- Undo and redo across both views, switch away and reopen the confirmed
  project. Check keyboard access, narrow screens and both themes.
- Test duplicate names, invalid code, stale commits, disconnects and failed
  rollback. Confirm typing does not run code and disabled execution cannot
  be bypassed by sending requests directly.
- Run SDK, app, server and browser checks, including the real Enso engine,
  Bike and Structured. Review screenshots of the shared controls.
