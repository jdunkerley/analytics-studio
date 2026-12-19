import type {
	SessionState,
	Step,
	WorkflowSession,
} from "@analytics-studio/sdk";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import {
	drawSelection,
	EditorView,
	keymap,
	lineNumbers,
} from "@codemirror/view";
import { useLayoutEffect, useRef } from "react";

// CodeMirror counts each line break as one character.
function coordinates(source: string, range: Step["range"]) {
	if (!range) return;
	const offset = (pos: number) =>
		source.slice(0, pos).replaceAll("\r\n", "\n").length;
	return { anchor: offset(range.from), head: offset(range.to) };
}

function stepAt(state: SessionState, selection: { from: number; to: number }) {
	return state.snapshot.steps.find(({ range }) => {
		const pos = coordinates(state.source, range);
		return pos && selection.from >= pos.anchor && selection.to <= pos.head;
	});
}

export default function SourceEditor({
	session,
	state,
	selected,
	consume,
	request,
	onSelect,
}: {
	session: WorkflowSession;
	state: SessionState;
	selected?: string;
	consume: (request: undefined) => void;
	request?: { id: string };
	onSelect: (id: string) => void;
}) {
	const parent = useRef<HTMLDivElement>(null);
	const extensions = useRef<Extension>([]);
	const editor = useRef<EditorView | null>(null);
	const external = useRef(false);
	// Track raw text because CodeMirror normalizes CRLF to LF.
	const editorSource = useRef(state.source);
	const pendingSelection = useRef(false);
	useLayoutEffect(() => {
		if (!parent.current) return;
		extensions.current = [
			lineNumbers(),
			drawSelection(),
			// Restore CodeMirror's selection when focus returns from the toolbar.
			EditorView.domEventHandlers({
				focus: (_event, view) => {
					view.focus();
				},
			}),
			history(),
			keymap.of([...defaultKeymap, ...historyKeymap]),
			EditorView.contentAttributes.of({
				"aria-label": "Workflow source",
				"aria-multiline": "true",
			}),
			EditorView.updateListener.of((update) => {
				if (update.docChanged) {
					external.current = false;
					// A caret move can precede several edits before matching ranges arrive.
					editorSource.current = update.state.doc.toString();
					void session.edit(editorSource.current);
				} else if (update.selectionSet) {
					const state = session.read();
					pendingSelection.current = state.source !== state.snapshot.source;
					if (pendingSelection.current) return;
					const step = stepAt(state, update.state.selection.main);
					if (step) onSelect(step.id);
				}
			}),
		];
		const view = new EditorView({
			parent: parent.current,
			doc: session.read().source,
			extensions: extensions.current,
		});
		editor.current = view;
		return () => {
			editor.current = null;
			view.destroy();
		};
	}, [session, onSelect]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!view) return;
		const { source, snapshot } = state;
		if (editorSource.current !== source) {
			editorSource.current = source;
			external.current = true;
			pendingSelection.current = false;
			// History from a different document revision must not leak into local undo.
			view.setState(
				EditorState.create({ doc: source, extensions: extensions.current }),
			);
		}
		if (snapshot.source !== source) return;
		if (pendingSelection.current) {
			pendingSelection.current = false;
			external.current = false;
			const step = stepAt(state, view.state.selection.main);
			if (step) onSelect(step.id);
		} else if (external.current) {
			external.current = false;
			const selection = coordinates(
				source,
				snapshot.steps.find((step) => step.id === selected)?.range,
			);
			if (selection) view.dispatch({ selection, scrollIntoView: true });
		}
	}, [state, selected, onSelect]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!request) return;
		consume(undefined);
		const current = session.read();
		const range = current.snapshot.steps.find(
			(step) => step.id === request.id,
		)?.range;
		if (view && range && current.snapshot.source === current.source) {
			view.dispatch({
				selection: coordinates(current.source, range),
				scrollIntoView: true,
			});
			view.focus();
		}
	}, [request, session, consume]);
	return <div ref={parent} className="text-sm leading-6" />;
}
