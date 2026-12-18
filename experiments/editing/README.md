# Editing the bike trips workflow

Run `pnpm compare:editing --repeat-each=3` from the repository root.
For manual exploration run `pnpm exec vite experiments/editing` and append
`/?model=structure&editor=monaco` to the origin. Alternatives are
`model=source` and `editor=codemirror`. The normal app entry point is unchanged.

## Recommendation for #4

Start with **CodeMirror and source-first editing**, subject to owner choice.
Both models passed the same exercise. Source-first retains the author's
text directly. It needs careful offset tracking but avoids generating every
comment and space from a structured document. The editor choice has clearer
evidence than the model choice.

| Document  | CodeMirror |   Monaco |
| --------- | ---------: | -------: |
| Source    |    60.6 ms | 218.6 ms |
| Structure |    56.2 ms | 226.2 ms |

For each pairing, sort the three logged ready times and take the middle value.
The table reports medians of three fresh Chromium contexts per pairing on one Windows machine,
one worker, local production preview. Timing starts at navigation and ends
after editor construction and initial projection. It excludes first paint
and deferred work. The sample is too small to rank the document models.

Vite reported 326 kB of minified CodeMirror JS (106 kB gzip) and 2,937 kB
of Monaco JS (753 kB gzip) plus 120 kB CSS, a 341 kB worker and a 155 kB
font. These are emitted assets, not measured network transfers. The shared
entry and HTML are excluded. Monaco needed explicit worker setup, the
suggestion contribution and an accessible text area. CodeMirror needed
history, keymaps, diagnostics and completion extensions.

## What survived

- Both start at 596. Updating the node between comments changes only
  `minimum  =  200` to `limit  =  160` and `at_least=minimum` to
  `at_least=limit`. The total becomes 757. Comments, doubled spaces,
  trailing newline and the folded filter survive this edit. Folding hides
  the graph control’s expression within one session. It resets on reopen.
  Neither editor’s native code folding is tested.
- Selecting the number and deleting its declaration leaves the last applied
  filter intact. Both editors report the unresolved consumer on line 6.
  Local undo (Ctrl+Z or Command+Z on macOS) restores the exact text.
  The driver also uses the platform shortcut for Select All (Ctrl+A or
  Command+A). In an exploratory replacement with
  `limit =`, Monaco split typing undo into multiple steps. CodeMirror used
  one. Apply always makes one document edit. Changing 160 to 300 yields
  384, Undo restores 757 and Redo restores 384.
- The browser driver reorders text. A separate test swaps each declaration
  with its leading comments as a group, slicing source lines or moving
  structured records without rewriting fields. Both restore the exact text.
  Source reload derives IDs from unique roles. Structure reload checks the
  stored IDs against those roles and restores the records, rejecting altered
  IDs. This cannot distinguish identity strategies for repeated operations.
  Source-first patches ranges in reverse
  order. Structure-first stores declarations with their formatting and
  comments, changes individual fields and prints the complete document.
  Both share the parser. New graph declarations without captured formatting
  were not tested. No text loss was observed in the tested LF inputs.
- Both expose a named textbox, selection and a status message. Ctrl+Space
  followed by Enter completes `sta` to `stations`. Chromium exposed an
  option in CodeMirror and a list item in Monaco. Screen readers and other
  browsers were not tested.

The prototype recognizes only these four operations, a non-negative safe
integer and one renameable number. Unique roles determine identity.
Ambiguous declarations and declaration name collisions are rejected. Completion is a
fixed vocabulary. The node controls stand in for a graph. Save accepts only
the in-memory snapshot from the same session. General parsing, multiple
steps of one kind, CRLF preservation, file validation and async execution
need separate tests before production use.
