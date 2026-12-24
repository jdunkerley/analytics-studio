# Compact component help

## Scope

Keep Design A in Studio’s shared AddStep and ComponentBrowser. Retain search,
the category rail, compact name-only rows, stars, ranked paging, selection
and the existing keyboard and touch controls. Remove the permanent details
pane on desktop and the documentation block below the list on narrow screens.
Use the freed space for results. The browser should stay compact and fully
inside the viewport, including after asynchronous discovery.

## Design A

Match the approved category-rail design throughout the existing picker.
Use a compact header with the receiver name in accented monospace and a
muted type when available. Place a search icon and live result count inside
the search field. Keep a single horizontally scrolling category row above results during search, with
coloured dots on groups and a neutral active background. Use a soft accent
fill and semibold name on the selected operation, quiet favourite controls,
and a thin separator above a short keyboard-hint footer. Keep the Studio
theme. Do not display concept labels or sample data.

Size the single-column panel to the strip and list. Aim for about 300px total for both on
desktop, shifting the panel inside the viewport when the trigger has too
little room above or below. Avoid a clipped first row on open. Keep arrows at both ends when categories overflow. Disable each arrow at its edge. Reveal the chosen category on selection and resize without changing the results when scrolling.

## Interaction

Place one small question-mark button beside the star on the selected row.
Reserve that space on other rows so changing selection never shifts names.
Its accessible name identifies the current component. It follows the row
that Enter would activate. A passing hover must not switch the help target.
Arrow keys or the first tap on an ambiguous overload can select an entry
without inserting it. Keep existing accessible signature and receiver
descriptions for distinguishing overloads.

Clicking, tapping or pressing Enter or Space on Help opens a small anchored
popover showing the selected name and the first paragraph of its plain-text
description. Constrain it to the viewport and allow long text to scroll.
For a name shared by several listed entries, also show the qualified name, receiver
and signature. Opening Help counts as inspecting that entry.
Show “No description available” if the entry lacks documentation. Hide
Help when nothing is selected. Escape dismisses help first and returns focus
to the button. Outside click, selection change, closing the picker or
switching projects dismisses stale help. Help never inserts or runs a call.

## Data and boundaries

Use the current SDK component descriptor and the existing Studio popover
or accessible overlay primitives. No new catalogue, network request, or
backend-specific browser. Keep unavailable-operation explanations.
Full integrated documentation in the right-hand Inspector area is a
follow-up. This change leaves Inspector content and selection untouched.

## Acceptance

Through File → Enso tables, verify source and receiver pickers on desktop
and narrow screens. Verify no permanent docs area, correct active help after
search, paging and category changes, keyboard dismissal and focus return,
touch use, unavailable help text and no write on help. Keep existing
favourite, overload, insertion and stale-result tests passing.
