/** Whether a blur happened because the user switched to another window or tab. The field is
 * still the active one and gets the focus back, so it must not commit or change. */
export const windowLeft = () => !document.hasFocus();
