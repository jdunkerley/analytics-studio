# Live editing in Studio Code

## Scope

Remove Apply and Discard from the editable Enso Code drawer. Synchronize
edits automatically in the existing shared CodeMirror editor. Leave the
separate Execute control for later. Keep Bike, Structured, read-only
preview and inline card submission behavior unchanged.

## Interaction

Update the editor immediately. After 400 ms without a change, submit the
latest changed text. Coalesce typing and paste into one edit per pause.
Use the existing status area for Live, Updating and Stale results. Show
the latest error in context and retain the text so the user can correct it.
Escape restores the last confirmed source for an unsent or rejected edit.
Do not imply that Escape can cancel code already executing.

Use the existing development-only execution gate. Before the first user
execution, explain that edits run automatically after a pause with the
user's file and network permissions, that a failed edit may run the
previous code again and that Undo cannot reverse external effects.
Keep the saved-code warning on reopen. Declining must leave the text
editable and unexecuted. Never prompt or retry in a loop.

## Data flow and failures

Extend the observable SDK draft session used by Workflow and SourceEditor.
Keep the confirmed snapshot, in-flight submission and latest text distinct.
Allow typing during execution. Serialize writes, retaining only the latest
queued text. After a successful write, use its confirmed revision for the
next change. An earlier response must never replace newer text, change the
cursor, or label old results as current. Do not submit changes caused by
loading a snapshot, card edits, Undo, Redo or editor synchronization.

Reuse the adapter's size checks, validation, verified evaluation, rollback
and history. Reject invalid edits without consuming history. A corrected
draft can resume after a verified rollback. Stop on conflict, uncertain
rollback or disconnect and preserve the user's text for recovery. Guard
project switches and history while writes are pending. Cancel timers on
restore, disconnect, project change and unmount.

## Acceptance

Test coalescing, typing during a delayed response, reverting text during
a write, late failure, rejected execution consent, correction, Escape,
disconnect, stale revision and cleanup. In File → Enso tables, change
rides.take 2 to rides.take 3 in Code and verify the downstream row count
and Inspector update without a button. Verify invalid text remains editable,
Undo and Redo restore confirmed results without echo writes, and existing
card editing, theme, receiver links and restricted preview still work.
