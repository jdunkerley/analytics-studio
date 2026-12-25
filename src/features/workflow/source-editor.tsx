import type {
	Step,
	StudioSession,
	WorkflowSnapshot,
} from "@analytics-studio/sdk";
import { autocompletion } from "@codemirror/autocomplete";
import {
	defaultKeymap,
	history,
	historyKeymap,
	invertedEffects,
	isolateHistory,
} from "@codemirror/commands";
import {
	type ChangeSet,
	EditorState,
	type Extension,
	StateEffect,
	StateField,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	drawSelection,
	EditorView,
	keymap,
	lineNumbers,
} from "@codemirror/view";
import { useLayoutEffect, useRef, useState } from "react";
import { useStudio } from "./studio";
import { highlights } from "./syntax";

const colorize = StateEffect.define<DecorationSet>();
const colors = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(value, tr) {
		for (const effect of tr.effects)
			if (effect.is(colorize)) return effect.value;
		return tr.docChanged ? Decoration.none : value;
	},
	provide: (field) => EditorView.decorations.from(field),
});

// CodeMirror history stores normalized text. Restore separators alongside
// it, including when undoing a deletion of the entire document.
const restoreBreaks = StateEffect.define<readonly string[]>();

// Map CodeMirror offsets back to the original text. Ask for them in ascending order.
function rawOffsets(source: string) {
	const pairs = source.matchAll(/\r\n/g);
	let pair = pairs.next();
	let extra = 0;
	return (offset: number) => {
		while (!pair.done && pair.value.index < offset + extra) {
			extra++;
			pair = pairs.next();
		}
		return offset + extra;
	};
}
// Preserve untouched separators even in mixed-ending projects. New lines follow the first one.
function updateSource(source: string, changes: ChangeSet) {
	const newline = source.match(/\r\n?|\n/)?.[0] ?? "\n";
	const raw = rawOffsets(source);
	let result = "",
		last = 0;
	changes.iterChanges((from, to, _a, _b, inserted) => {
		result +=
			source.slice(last, raw(from)) +
			inserted.sliceString(0, inserted.length, newline);
		last = raw(to);
	});
	return result + source.slice(last);
}

// CodeMirror counts each line break as one character.
function coordinates(source: string, range: Step["range"]) {
	if (!range) return;
	const offset = (pos: number) =>
		source.slice(0, pos).replaceAll("\r\n", "\n").length;
	return { anchor: offset(range.from), head: offset(range.to) };
}

function stepAt(
	{ source, steps }: WorkflowSnapshot,
	selection: { from: number; to: number },
) {
	return steps.find(({ range }) => {
		const pos = coordinates(source, range);
		return pos && selection.from >= pos.anchor && selection.to <= pos.head;
	});
}
const empty: WorkflowSnapshot = { source: "", steps: [], logs: [] };
/** The confirmed document, and the text that the editor has to show. */
function shown({ document = empty, draft }: ReturnType<StudioSession["read"]>) {
	return { document, source: draft?.source ?? document.source };
}

/** Edit the Code of a session that accepts drafts. */
export default function SourceEditor({
	session,
	change,
	compose,
	locked,
	formOpen,
	selected,
	consume,
	request,
	onSelect,
}: {
	session: StudioSession;
	/** Called with the whole text after each change. */
	change: (source: string) => void;
	/** Called when an input method starts to compose text, and once it is done. */
	compose: (composing: boolean) => void;
	/** Nothing can be typed. */
	locked: boolean;
	/** A card has an open field, which is why. */
	formOpen: boolean;
	selected?: string;
	consume: (request: undefined) => void;
	request?: { id: string };
	onSelect: (id: string) => void;
}) {
	const state = useStudio(session);
	const { document, source } = shown(state);
	const [blocked, setBlocked] = useState(false);
	const parent = useRef<HTMLDivElement>(null);
	const extensions = useRef<Extension>([]);
	const editor = useRef<EditorView | null>(null);
	const external = useRef(false);
	// Track raw text because CodeMirror normalizes CRLF to LF.
	const editorSource = useRef(source);

	const pendingSelection = useRef(false);
	const latest = useRef({ change, compose, locked, formOpen });
	useLayoutEffect(() => {
		latest.current = { change, compose, locked, formOpen };
	}, [change, compose, locked, formOpen]);
	useLayoutEffect(() => {
		if (!parent.current) return;
		function refuses() {
			const { locked, formOpen } = latest.current;
			setBlocked(formOpen);
			return locked || formOpen;
		}
		extensions.current = [
			colors,
			invertedEffects.of((tr) =>
				tr.docChanged
					? [restoreBreaks.of(editorSource.current.match(/\r\n?|\n/g) ?? [])]
					: [],
			),
			lineNumbers(),
			autocompletion({
				activateOnTyping: false,
				interactionDelay: 0,
				override: [
					(context) => {
						const current = session.read();
						const { source } = shown(current);
						if (
							!context.explicit ||
							refuses() ||
							source.replaceAll(/\r\n?/g, "\n") !== context.state.doc.toString()
						)
							return null;
						const { main } = context.state.selection;
						const raw = rawOffsets(source);
						const selection = { from: raw(main.from), to: raw(main.to) };
						const options = (session.source?.complete?.(selection) ?? []).map(
							({ label, append }) => ({
								label,
								apply(view: EditorView) {
									const { document, draft } = session.read();
									if (refuses() || draft || document !== current.document)
										return;
									const insert = append.replaceAll(/\r\n?/g, "\n");
									const from = view.state.doc.length;
									view.dispatch({
										changes: { from, insert },
										selection: { anchor: from + insert.length },
										scrollIntoView: true,
									});
								},
							}),
						);
						return options.length
							? { from: context.pos, options, filter: false }
							: null;
					},
				],
			}),
			drawSelection(),
			// Restore CodeMirror's selection when focus returns from the toolbar.
			EditorView.domEventHandlers({
				blur: () => {
					setBlocked(false);
				},
				focus: (_event, view) => {
					view.focus();
				},
			}),
			// These run before CodeMirror acts on the event, which can change the text at once.
			// React would hear of a composition only afterwards.
			EditorView.domEventObservers({
				compositionstart: () => latest.current.compose(true),
				// The last change can follow the event, and so can the next composition.
				compositionend: (_event, view) => {
					setTimeout(() => latest.current.compose(view.compositionStarted));
				},
			}),
			history(),
			keymap.of([
				{
					key: "Escape",
					run: () => {
						const { draft, connection } = session.read();
						// A lost project cannot take the text any more, so leave it for copying.
						if (!draft || connection !== "open") return false;
						session.source?.discard();
						return true;
					},
				},
				...defaultKeymap,
				...historyKeymap,
			]),
			EditorView.contentAttributes.of({
				"aria-label": "Workflow source",
				"aria-multiline": "true",
			}),
			EditorView.updateListener.of((update) => {
				if (update.docChanged) {
					external.current = false;
					// A caret move can precede several edits before matching ranges arrive.
					const breaks = update.transactions
						.flatMap((tr) => tr.effects)
						.filter((effect) => effect.is(restoreBreaks))
						.at(-1)?.value;
					let index = 0;
					editorSource.current = breaks
						? update.state.doc
								.toString()
								.replaceAll("\n", () => breaks[index++] ?? "\n")
						: editorSource.current.includes("\r")
							? updateSource(editorSource.current, update.changes)
							: update.state.doc.toString();
					latest.current.change(editorSource.current);
				} else if (update.selectionSet) {
					const { document, source } = shown(session.read());
					pendingSelection.current = source !== document.source;
					if (pendingSelection.current) return;
					const step = stepAt(document, update.state.selection.main);
					if (step) onSelect(step.id);
				}
			}),
		];
		const view = new EditorView({
			parent: parent.current,
			// History transactions bypass transaction filters. Guard the whole batch.
			dispatchTransactions(transactions, view) {
				if (transactions.some((tr) => tr.docChanged) && refuses()) return;
				view.update(transactions);
			},
			doc: editorSource.current,
			extensions: extensions.current,
		});
		editor.current = view;
		return () => {
			editor.current = null;
			view.destroy();
		};
	}, [session, onSelect]);
	// Undo takes back one submission at a time where each follows a pause in typing. A
	// project that runs every keystroke would undo single letters.
	const submitted =
		state.draft?.status === "pending" && !!session.source?.submitDelay;
	useLayoutEffect(() => {
		if (submitted)
			editor.current?.dispatch({ annotations: isolateHistory.of("after") });
	}, [submitted]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!view) return;
		const replaced = editorSource.current !== source;
		if (replaced) {
			editorSource.current = source;
			external.current = true;
			pendingSelection.current = false;
			// History from a different document revision must not leak into local undo.
			view.setState(
				EditorState.create({
					doc: source,

					extensions: extensions.current,
				}),
			);
		}
		if (document.source !== source) return;
		if (pendingSelection.current) {
			pendingSelection.current = false;
			external.current = false;
			const step = stepAt(document, view.state.selection.main);
			if (step) onSelect(step.id);
		} else if (external.current) {
			external.current = false;
			const selection = coordinates(
				source,
				document.steps.find((step) => step.id === selected)?.range,
			);
			if (selection) view.dispatch({ selection, scrollIntoView: true });
		}
	}, [document, source, selected, onSelect]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!view || document.source !== source) return;
		const marks = highlights(document).flatMap(({ from, to, style, tone }) => {
			const range = coordinates(source, { from, to });
			if (
				!range ||
				range.head <= range.anchor ||
				range.head > view.state.doc.length
			)
				return [];
			return [
				Decoration.mark({
					class: "syntax " + style,
					attributes: { "data-tone": tone ?? "source" },
				}).range(range.anchor, range.head),
			];
		});
		view.dispatch({ effects: colorize.of(Decoration.set(marks, true)) });
	}, [document, source]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!request) return;
		consume(undefined);
		const { document, source } = shown(session.read());
		const range = document.steps.find((step) => step.id === request.id)?.range;
		if (view && range && document.source === source) {
			view.dispatch({
				selection: coordinates(source, range),
				scrollIntoView: true,
			});
			view.focus();
		}
	}, [request, session, consume]);
	return (
		<>
			{blocked && (
				<p role="status" className="text-sm text-muted">
					Press Enter or Escape in the open field before changing Code.
				</p>
			)}
			<div ref={parent} className="text-sm leading-6" />
		</>
	);
}
