import {
	autocompletion,
	completeFromList,
	completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { forEachDiagnostic, setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
export function mount(
	parent: HTMLElement,
	source: string,
	changed: () => void,
) {
	const state = (doc: string) =>
		EditorState.create({
			doc,
			extensions: [
				EditorView.contentAttributes.of({ "aria-label": "Workflow code" }),
				history(),
				autocompletion({
					interactionDelay: 0,
					override: [
						completeFromList(["minimum", "stations", "busy", "total"]),
					],
				}),
				keymap.of([...completionKeymap, ...historyKeymap, ...defaultKeymap]),
				EditorView.updateListener.of((update) => {
					if (update.docChanged) queueMicrotask(changed);
				}),
			],
		});
	const view = new EditorView({ parent, state: state(source) });
	return {
		markerLines: () => {
			const lines: number[] = [];
			forEachDiagnostic(view.state, (_, from) =>
				lines.push(view.state.doc.lineAt(from).number),
			);
			return lines;
		},
		read: () => view.state.doc.toString(),
		write: (text: string) => view.setState(state(text)),
		select: (line: number) => {
			const { from, to } = view.state.doc.line(line);
			view.dispatch({ selection: { anchor: from, head: to } });
			view.focus();
		},
		mark: (line: number, message: string) => {
			const range = line ? view.state.doc.line(line) : null;
			view.dispatch(
				setDiagnostics(
					view.state,
					range
						? [{ from: range.from, to: range.to, severity: "error", message }]
						: [],
				),
			);
		},
	};
}
