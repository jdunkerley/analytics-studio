# Studio theme dropdown

## Scope

Polish the existing Theme control in the shared Studio shell for every
project. Preserve the position and size of the rightmost toolbar button.
Keep the File and Edit menus, project actions and canvas unchanged.

## Interaction

Keep the monitor, sun or moon icon on the button. Give it a subtle tinted
background while hovered or open, a visible focus outline, and an accessible
name of Theme with the current setting available to assistive technology.

Open a compact panel aligned to the button's right edge with a small gap,
rounded corners, a fine border and a soft shadow. Use Studio's surface,
text, muted and accent colours. Show System, Light and Dark in that order,
each with a matching Lucide icon, a left-aligned label and space for a
trailing checkmark. Mark the selected setting with a checkmark and gentle
accent tint. Keep keyboard focus distinct from selection.

## Shared implementation and state

Use the shared shadcn base-nova Select primitive backed by Base UI, adapted
once to Studio tokens. The native select is simpler but leaves the open
panel's styling to the platform. Keep the existing ThemeControl state,
first-paint logic and system preference listener. Selecting a value applies
it immediately and closes the panel. Persist explicit choices in studio.theme
and clear the key for System. Storage failures leave the live choice usable.

## Acceptance

- Open with pointer, touch, Enter or Space. Navigate by arrow keys, select
  with Enter and expose the selected option to screen readers.
- Escape cancels and restores button focus. Clicking outside dismisses
  without changing the theme. Opening the selector closes other menus.
- Confirm selection, reload persistence and live OS changes in System mode.
- Check both themes at desktop and 390px widths. The menu stays onscreen,
  avoids clipping and does not shift the toolbar or canvas.
- Verify the same control in Bike, Structured and Enso through Studio's
  normal entry point. Keep the existing theme and first-paint tests.
