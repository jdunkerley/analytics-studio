import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/editor/contrib/suggest/browser/suggestController.js";
import Worker from "monaco-editor/editor/editor.worker.js?worker";
export function mount(
	parent: HTMLElement,
	source: string,
	changed: () => void,
) {
	Object.assign(globalThis, {
		MonacoEnvironment: { getWorker: () => new Worker() },
	});
	monaco.languages.registerCompletionItemProvider("plaintext", {
		provideCompletionItems(model, pos) {
			const word = model.getWordUntilPosition(pos);
			const range = new monaco.Range(
				pos.lineNumber,
				word.startColumn,
				pos.lineNumber,
				word.endColumn,
			);
			return {
				suggestions: ["minimum", "stations", "busy", "total"].map((label) => ({
					label,
					insertText: label,
					range,
					kind: monaco.languages.CompletionItemKind.Variable,
				})),
			};
		},
	});
	const view = monaco.editor.create(parent, {
		value: source,
		language: "plaintext",
		ariaLabel: "Workflow code",
		automaticLayout: true,
		editContext: false,
		minimap: { enabled: false },
		accessibilitySupport: "on",
	});
	const model = view.getModel();
	if (!model) throw new Error("Missing model");
	view.onDidChangeModelContent(() => queueMicrotask(changed));
	return {
		markerLines: () =>
			monaco.editor
				.getModelMarkers({ resource: model.uri, owner: "workflow" })
				.map((marker) => marker.startLineNumber),
		read: () => model.getValue(monaco.editor.EndOfLinePreference.LF),
		write: (text: string) => model.setValue(text),
		select: (line: number) => {
			view.setSelection(
				new monaco.Range(line, 1, line, model.getLineMaxColumn(line)),
			);
			view.focus();
		},
		mark: (line: number, message: string) =>
			monaco.editor.setModelMarkers(
				model,
				"workflow",
				line
					? [
							{
								startLineNumber: line,
								endLineNumber: line,
								startColumn: 1,
								endColumn: model.getLineMaxColumn(line),
								severity: monaco.MarkerSeverity.Error,
								message,
							},
						]
					: [],
			),
	};
}
