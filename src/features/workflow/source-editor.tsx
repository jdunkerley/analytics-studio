import type {
	SessionState,
	Step,
	WorkflowSession,
} from "@analytics-studio/sdk";
import { autocompletion } from "@codemirror/autocomplete";
import {
	defaultKeymap,
	history,
	historyKeymap,
	invertedEffects,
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

// Map CodeMirror offsets back to the original text, preserving untouched
// separators even in mixed-ending projects. New lines follow the first one.
function updateSource(source: string, changes: ChangeSet) {
	const newline = source.match(/\r\n?|\n/)?.[0] ?? "\n";
	const pairs = source.matchAll(/\r\n/g);
	let pair = pairs.next();
	let extra = 0;
	function raw(offset: number) {
		while (!pair.done && pair.value.index < offset + extra) {
			extra++;
			pair = pairs.next();
		}
		return offset + extra;
	}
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

type DocumentState = Pick<SessionState, "snapshot" | "source">;

function stepAt(state: DocumentState, selection: { from: number; to: number }) {
	return state.snapshot.steps.find(({ range }) => {
		const pos = coordinates(state.source, range);
		return pos && selection.from >= pos.anchor && selection.to <= pos.head;
	});
}

export default function SourceEditor({
	session,
	onDraft,
	onRestore,
	locked,
	formOpen,
	state,
	selected,
	consume,
	request,
	onSelect,
}: {
	session?: WorkflowSession;
	onRestore?: () => void;
	onDraft?: (source: string) => void;
	locked?: boolean;
	formOpen?: boolean;
	state: DocumentState;
	selected?: string;
	consume: (request: undefined) => void;
	request?: { id: string };
	onSelect: (id: string) => void;
}) {
	const [blocked, setBlocked] = useState(false);
	const parent = useRef<HTMLDivElement>(null);
	const extensions = useRef<Extension>([]);
	const editor = useRef<EditorView | null>(null);
	const external = useRef(false);
	// Track raw text because CodeMirror normalizes CRLF to LF.
	const editorSource = useRef(state.source);
	const confirmed = useRef(state.snapshot);
	const pendingSelection = useRef(false);
	const documentState = useRef({ state, onDraft, onRestore, locked, formOpen });
	useLayoutEffect(() => {
		documentState.current = { state, onDraft, onRestore, locked, formOpen };
	}, [state, onDraft, onRestore, locked, formOpen]);
	useLayoutEffect(() => {
		if (!parent.current) return;
		function cardOpen() {
			const open =
				documentState.current.formOpen ??
				!!document.querySelector(".step form");
			setBlocked(open);
			return open;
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
						if (!session) return null;
						const current = session.read();
						if (
							!context.explicit ||
							cardOpen() ||
							current.status !== "applied" ||
							current.source.replaceAll(/\r\n?/g, "\n") !==
								context.state.doc.toString()
						)
							return null;
						const parent = stepAt(current, context.state.selection.main);
						const options = (session.operations ?? [])
							.filter(
								(op) => op.defaults && (!parent || op.producer === parent.id),
							)
							.map((op) => {
								const producer = current.snapshot.steps.find(
									(s) => s.id === op.producer,
								);
								return {
									label:
										op.label + (producer ? " · from " + producer.name : ""),
									apply(view: EditorView) {
										if (
											cardOpen() ||
											session.read() !== current ||
											!op.defaults
										)
											return;
										const next = op.append(op.name, op.defaults);
										if (!next.startsWith(current.source)) return;
										const insert = next
											.slice(current.source.length)
											.replaceAll(/\r\n?/g, "\n");
										const from = view.state.doc.length;
										view.dispatch({
											changes: { from, insert },
											selection: { anchor: from + insert.length },
											scrollIntoView: true,
										});
									},
								};
							});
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
			history(),
			keymap.of([
				{
					key: "Escape",
					run: () => {
						if (!session) {
							const restore = documentState.current.onRestore;
							restore?.();
							return !!restore;
						}
						const current = session.read();
						if (
							current.status === "applied" ||
							current.pendingStepId !== undefined
						)
							return false;
						session.discard();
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
					const source = editorSource.current;
					if (!session) {
						documentState.current.onDraft?.(source);
						return;
					}
					void session.edit(source).then(() => {
						const latest = session.read();
						if (latest.status !== "draft" || latest.source !== source) return;
						const mapping = session.ambiguousRenames;
						if (
							mapping.length &&
							!window.confirm(
								"Reuse step names?\n" +
									mapping
										.map(
											(pair) =>
												(pair.from ?? "(new)") +
												" → " +
												(pair.to ?? "(removed)"),
										)
										.join("\n"),
							)
						) {
							session.discard();
							return;
						}
						session.apply(true);
					});
				} else if (update.selectionSet) {
					const state = session?.read() ?? documentState.current.state;
					pendingSelection.current = state.source !== state.snapshot.source;
					if (pendingSelection.current) return;
					const step = stepAt(state, update.state.selection.main);
					if (step) onSelect(step.id);
				}
			}),
		];
		const view = new EditorView({
			parent: parent.current,
			// History transactions bypass transaction filters. Guard the whole batch.
			dispatchTransactions(transactions, view) {
				if (
					transactions.some((tr) => tr.docChanged) &&
					(cardOpen() || documentState.current.locked)
				)
					return;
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
	useLayoutEffect(() => {
		const view = editor.current;
		if (!view) return;
		const { source, snapshot } = state;
		const replaced = editorSource.current !== source;
		const committed =
			!session && snapshot.source === source && confirmed.current !== snapshot;
		if (committed) confirmed.current = snapshot;
		if (replaced || committed) {
			editorSource.current = source;
			external.current = replaced;
			if (replaced) pendingSelection.current = false;
			// History from a different document revision must not leak into local undo.
			view.setState(
				EditorState.create({
					doc: source,
					selection: replaced ? undefined : view.state.selection,
					extensions: extensions.current,
				}),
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
	}, [state, selected, onSelect, session]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!view || state.snapshot.source !== state.source) return;
		const marks = highlights(state.snapshot).flatMap(
			({ from, to, style, tone }) => {
				const range = coordinates(state.source, { from, to });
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
			},
		);
		view.dispatch({ effects: colorize.of(Decoration.set(marks, true)) });
	}, [state.snapshot, state.source]);
	useLayoutEffect(() => {
		const view = editor.current;
		if (!request) return;
		consume(undefined);
		const current = session?.read() ?? documentState.current.state;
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
