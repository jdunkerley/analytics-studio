import { createContext } from "react";

// Register the mounted form so competing edits cannot unmount unsaved fields.
export const CardForm = createContext<{
	open: boolean;
	/** False when a card cannot be added. */
	adding: boolean;
	/** What the user has to do first, if an open field or condition is all that prevents
	 * other edits. */
	reason?: string;
	register?: (form: HTMLFormElement | null) => void;
}>({ open: false, adding: true });
