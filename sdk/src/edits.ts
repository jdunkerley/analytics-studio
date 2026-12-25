import type { GraphBinding, PortRef } from "./graph";

export type GraphCommand =
	| {
			readonly kind: "configure";
			readonly nodeId: string;
			readonly operationId: string;
			readonly producer?: PortRef;
			readonly values: readonly string[];
	  }
	| { readonly kind: "rename"; readonly nodeId: string; readonly name: string }
	| {
			readonly kind: "setValue";
			readonly nodeId: string;
			readonly value: string | number | boolean | null;
	  }
	| {
			readonly kind: "setExpression";
			readonly nodeId: string;
			readonly expression: string;
	  }
	| {
			readonly kind: "setInput";
			readonly target: PortRef;
			readonly binding: GraphBinding;
	  }
	| {
			readonly kind: "swapInputs";
			readonly first: PortRef;
			readonly second: PortRef;
	  }
	| {
			readonly kind: "create";
			readonly operationId: string;
			readonly producer?: PortRef;
			readonly name: string;
			readonly values: readonly string[];
	  }
	| {
			readonly kind: "insert";
			readonly target: PortRef;
			readonly operationId: string;
			readonly values: readonly string[];
	  }
	| { readonly kind: "delete"; readonly nodeIds: readonly string[] }
	| { readonly kind: "bypass"; readonly nodeIds: readonly string[] }
	| {
			readonly kind: "move";
			readonly nodeId: string;
			readonly target: PortRef;
	  };

/** Value of an argument whose selected file travels as the edit's attachment. */
export const selectedFile = "Selected CSV";

export interface ArgumentFile {
	readonly index: number;
	readonly file: {
		readonly name: string;
		readonly size: number;
		arrayBuffer(): Promise<ArrayBuffer>;
	};
}
export interface GraphEdit {
	/** Selected file for a supported call argument. Transfer only with the edit. */
	readonly attachment?: ArgumentFile;
	readonly graphId: string;
	readonly baseRevision: number;
	readonly commands: readonly GraphCommand[];
}

export interface EditSummary {
	readonly description: string;
	/** The nodes that a committed edit created and removed, and those that its commands name
	 * and that it changed. Others may be here too, such as those that changed with them. An edit whose only
	 * command is a `create` names the new node first, because a call finds the card that
	 * replaces it that way. In any other edit the order says nothing. A preview may leave out a node that has no
	 * ID yet. Undo, redo and Code leave this empty. */
	readonly affected: readonly string[];
}

export type EditFailure =
	| { readonly status: "conflict"; readonly revision: number }
	| {
			readonly status: "rejected";
			readonly message: string;
			/** The same document is readable again at this revision, so an unchanged value may be retried. */
			readonly restored?: number;
	  }
	| { readonly status: "unchanged" };

export type EditPreview =
	EditFailure | ({ readonly status: "ready" } & EditSummary);
export type EditResult =
	| EditFailure
	/** The edit was sent but no answer came, so the backend may have saved it. Only
	 * opening the project again shows whether it did. */
	| { readonly status: "unknown"; readonly message: string }
	| ({ readonly status: "committed"; readonly revision: number } & EditSummary);

/** What to tell the user about an edit or history step that was not confirmed. */
export function editProblem(result: EditResult): string | undefined {
	switch (result.status) {
		case "committed":
		case "unchanged":
			return;
		case "conflict":
			return "Workflow changed. Start the edit again.";
		case "rejected":
			return result.message.trim() || "Could not apply the edit.";
		case "unknown":
			return result.message + " Your change may have been saved.";
		default:
			// Never take an outcome that this does not know for success.
			result satisfies never;
			return "Could not apply the edit.";
	}
}

/** Structured backends may implement this interface without an evaluator. */
export interface GraphEditor {
	previewGraphEdit(request: GraphEdit): EditPreview;
	commitGraphEdit(request: GraphEdit): Promise<EditResult>;
}

/** JSON converts non-finite numbers to null and negative zero to zero. Reject them locally too. */
export function validateEditNumbers(request: GraphEdit) {
	if (!Number.isSafeInteger(request.baseRevision) || request.baseRevision < 0)
		throw Error("Invalid graph revision.");
	for (const command of request.commands) {
		const value =
			command.kind === "setValue"
				? command.value
				: command.kind === "setInput" && command.binding.kind === "literal"
					? command.binding.value
					: undefined;
		if (
			typeof value === "number" &&
			(!Number.isFinite(value) || Object.is(value, -0))
		)
			throw Error("Numeric values must be finite and cannot be negative zero.");
	}
}

export function serializeGraphEdit(request: GraphEdit): string {
	validatePlainEdit(request);
	return JSON.stringify(request);
}

export function validatePlainEdit(request: GraphEdit) {
	if (request.attachment !== undefined)
		throw Error("File attachments require an upload-capable editor.");
	validateEditNumbers(request);
}
