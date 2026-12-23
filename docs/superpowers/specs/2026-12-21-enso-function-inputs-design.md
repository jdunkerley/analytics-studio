# Add functions from Enso suggestions

Extend the existing Studio + picker and inline card controls for discovered calls
in trusted local editing. Use Table.zip as a multi-input example, not an
allowlist. Keep the restricted preview allowlist and non-Enso behavior.

## Behavior

Show required inputs immediately. A parameter with no default or a
Missing_Argument sentinel needs a value. Bind self from the selected card.
Use an Add argument (+) button to reveal other unset parameters in
signature order with type and default hints. Allow removal to return to
the engine default. Keep default omission distinct from explicit empty text,
zero and False. Name arguments following an omitted parameter.

Offer compatible graph outputs for feeds, tag choices and booleans, text
and numeric inputs, and a trusted single-expression input for other types.
Keep function browsing and show a reason when a call cannot be represented.
On an existing function card, expose + Add argument using the same widgets
and descriptor. Preserve supplied arguments, allow optional inputs to be
changed or removed, and keep the card identity. Continue supporting inline
expression editing and live Code for subsequent changes.

## Data and execution

Extend SDK discovery and graph commands once. Keep Enso interpretation
in the adapter. Resolve the current descriptor and validate graph revision,
scope, input identities, types and syntax on the server. Generate calls
from live suggestions, including receiver methods and resolvable static
sources. Keep the development opt-in and automatic execution warning.
Use the existing AST, graph, wires, evaluation, verified rollback, undo
and redo. Show all direct producer references, including named arguments.
Reject ambiguous references and cycles. Preserve drafts on rejection.

## Acceptance

Exercise zip with two table cards, omitted and explicit options, wires,
rename, undo, redo and reopen. Verify another discovered method without
adding a method-specific rule. Test required sentinels, out-of-order
option selection, addition and removal on existing cards, invalid inputs, stale discovery, preview
restrictions and live Code round trips. Keep current table and integer
preview limits. Nested graph references, a full widget catalogue and
the separate Execute control are out of scope.
