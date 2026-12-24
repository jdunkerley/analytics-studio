import { createContext } from "react";

// Register the mounted form so competing edits cannot unmount unsaved fields.
export const CardForm = createContext<{
	open: boolean;
	/** False when a card cannot be added. */
	adding: boolean;
	register?: (form: HTMLFormElement | null) => void;
}>({ open: false, adding: true });
