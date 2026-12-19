import { createContext } from "react";

// Register the mounted form so competing edits cannot unmount unsaved fields.
export const CardForm = createContext<{
	open: boolean;
	register?: (form: HTMLFormElement | null) => void;
}>({ open: false });
