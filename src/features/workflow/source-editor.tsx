import type { WorkflowSession } from "@analytics-studio/sdk";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "react";
export default function SourceEditor({
	session,
}: {
	session: WorkflowSession;
}) {
	const parent = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!parent.current) return;
		const view = new EditorView({
			parent: parent.current,
			doc: session.read().source,
			extensions: [
				lineNumbers(),
				history(),
				keymap.of([...defaultKeymap, ...historyKeymap]),
				EditorView.contentAttributes.of({
					"aria-label": "Workflow source",
					"aria-multiline": "true",
				}),
				EditorView.updateListener.of((update) => {
					if (update.docChanged) void session.edit(update.state.doc.toString());
				}),
			],
		});
		return () => view.destroy();
	}, [session]);
	return <div ref={parent} className="text-sm leading-6" />;
}
