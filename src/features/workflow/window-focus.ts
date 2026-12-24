/** Whether a blur happened because the user switched to another window or tab. The field is
 * still the active one and gets the focus back, so it must not commit or change. */
export const windowLeft = () => !document.hasFocus();
/** Whether no control has the focus. Then it can be given to one without taking it from
 * whatever the user turned to meanwhile. */
export const nothingFocused = () => document.activeElement === document.body;
