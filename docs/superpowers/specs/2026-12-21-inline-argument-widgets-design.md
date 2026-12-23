# One canvas with inline argument widgets

## Add a function first

1. Click the output + or drag it onto empty canvas. Pick a function in
   the shared browser. The browser closes immediately. The new card has
   a unique editable name, its receiver wire and all required inputs.
   There is no setup form, Add confirmation or second editor. Adding
   a source follows the same sequence without a receiver.
2. For example, choosing zip from trips gives a zip card connected to
   trips, with a visible unfilled right port. Drag another table's output
   onto right or select that output from the port using the keyboard.
   A literal input can be filled directly in its widget or connected
   to a compatible output. Never silently choose a feed.
3. Until required inputs are filled, show which are missing on the card.
   Keep the card on the editable graph without sending incomplete code
   for execution or showing a fabricated result. When complete, validate
   and commit automatically through the adapter. A complete function
   with no missing inputs can run immediately under existing trust rules.
4. On this or any existing card, + lists only unused optional parameters.
   Pick right_prefix to place a string widget on the zip card. Enter a
   value there. Remove it to use the default. The function browser stays
   closed throughout. The output + remains available to start a new step.

## Incomplete cards

Keep incomplete edits in the shared SDK editing state. Allow more cards
and connections while a card is waiting, including adding a source to
supply a missing input. Block only dependent execution. Display the last
confirmed Code and mark pending changes clearly. Guard conflicting Code
edits and warn before losing incomplete work on reload or project switch.
Support undoing or deleting an incomplete card without running it.
Preserve the card and entered values when execution fails. The alternative
of writing placeholders into each backend would require distinct source
syntax and would risk executing an incomplete graph.

## One canvas contract

An action belongs to the canvas. Opening a project supplies data and an
adapter to the same canvas. A user who learns how to connect a card,
add an argument, change a value or undo an edit can use that interaction
in any editable project.

Replace the current split between local session, structured editor and
remote picker at the canvas boundary with one observable SDK interface.
The canvas receives one graph, one revision, one set of editing actions
and one source of pending, error and history state. It never tests which
session shape it received. Adapters translate requests into backend
operations. A type mismatch, cycle, stale revision, disconnected project
or read-only document can prevent an individual edit. Project identity
does not select a different set of tools.

Treat missing adapter implementations as work to finish. Hiding a control
or reporting a permanent unsupported operation does not count as parity.
Use the same interaction tests against all three projects, including
connecting an existing input and moving an existing wire. Record any
genuinely unrepresentable operation for owner review.

## Moving existing wires

Use the same output controls and connection preview to replace one
binding or swap two connected inputs. Only interactive dots start a move.
For Enso, support direct receivers and named or positional arguments.
Each new producer must precede its consumer. Use the argument's discovered
feeds for positional and named inputs, and require the same resolved
method for a receiver. When discovery is unavailable, keep positional
arguments read-only because their parameter names are unknown. Block
password inputs even when identified only by name. For other named inputs
and receivers, fall back to the connected output’s type. Check the result
through the engine before saving.

Check both directions before a swap. Reject stale previews and invalid
connections without changing either side. Reconnecting the same output
leaves history unchanged. A swap preserves card IDs and unrelated code.
One Undo restores both bindings. Check with zip by exchanging self and
right, then undoing and reconnecting only self.

## Shared controls

Bike, Structured and Enso use one WorkflowCanvas, StepView, Outputs,
argument menu and widget renderer. Keep the same controls and gestures
wherever a card has arguments. Put backend syntax, binding, validation
and execution in SDK adapters. Never infer an operation from a project name.
Keep Execute for later.

Structured uses the card selector for optional feeds. The port menu keeps
swap and insertion actions. The adapter prefixes numeric sources with
**From** because a source name can also be a valid literal. Store the
selected native node ID. Preserve exact whitespace in choice values and
make unusual spacing visible in the labels. Validate prospective wires
without generating card menus for every target. Keep only the selected
output on each Structured card and list compatible alternatives on focus.
Use Remove to clear a connected feed.

## Interaction

- Drag the output + to empty canvas or click it to open the same picker
  with the producer selected. A drop on an input goes through shared
  connection preview. Explain incompatible or unsupported drops.
- Show required feeds and supplied values on the card. Its argument +
  opens a compact, keyboard-accessible list of unused optional arguments
  in signature order, with type and default hints. Hide it if none remain.
  Selection reveals and focuses a widget in place without running code.
  Escape cancels an uncommitted addition. Remove restores omission.
- Use the same widgets on new and existing cards. Boolean uses a checkbox,
  integer and float use validated number fields, date, time and local
  datetime use their matching controls, string uses a text field.
  Keep typed values distinct from omission, including false, zero and
  empty text. Preserve precision and time zones or offer expression
  editing when a literal cannot be represented without loss.
- Password uses a masked field with no prefilled secret. Only an adapter
  with a secure credential reference may bind it. Never put a password
  into source, browser storage, logs, history or a preview. Explain when
  secure binding is unavailable. Credential storage is outside this slice.
  The Enso adapter recognizes password and *_password labels only. Other
  labels such as token and api_key are ordinary arguments. Do not use
  them for secrets.
- Reuse existing feed selection, tag choices and expression editing for
  other inputs. Preserve existing expressions until explicitly changed.
  A read-only or unavailable operation explains its limitation in place.

## Data and failure handling

Expose one SDK argument descriptor with stable parameter identity, kind,
choices, default, current binding and editability. Each adapter resolves
its real metadata. Route edits through the existing revision-checked
preview and commit flow. Commit valid field changes on Enter or blur and
direct selections immediately. Preserve rejected drafts without resubmitting
unchanged rejected text. An adapter that restores the same graph after a
failed evaluation, such as Bike, can allow Enter to retry that value.
Keep pending, disconnected and stale protections.
Update source, ports, previews, Inspector and history from confirmed state.
Keep live Code as the escape hatch for complex expressions.

## Acceptance

Exercise edge drag and the same card paths on Bike, Structured and real
Enso. Verify selection creates a card immediately, required ports accept
connections, literal widgets accept values, missing inputs prevent execution
and completing the last required input triggers one commit. Cover adding
a missing producer later, keyboard open, cancel and focus, all eight widget kinds,
omitted defaults, invalid values, secret isolation, unsupported bindings,
conflict, undo and redo. On an existing zip card add right_prefix, edit
it in place, change keep_unmatched and remove the prefix without opening
the full picker. Check generated source, both wires and confirmed results.
