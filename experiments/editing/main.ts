import { Diagnostic, Session } from "./model";

const params = new URLSearchParams(location.search);
const mode = params.get("model") === "structure" ? "structure" : "source";
const editor = params.get("editor") === "monaco" ? "monaco" : "codemirror";
let session = new Session(mode);
function element<T extends HTMLElement = HTMLElement>(selector: string) {
	const el = document.querySelector<T>(selector);
	if (!el) throw new Error(selector);
	return el;
}
element("#mode").textContent = `${editor} / ${mode}`;
const minimum = element<HTMLInputElement>("#minimum");
const name = element<HTMLInputElement>("#name");
const output = element("output");
const actions = ["edit", "undo", "redo", "reload"];
const adapter =
	editor === "monaco" ? await import("./monaco") : await import("./codemirror");
const code = adapter.mount(element("#code"), session.source, inspect);
function inspect() {
	const draft = code.read();
	const dirty = draft !== session.source;
	const apply = element<HTMLButtonElement>("#apply");
	apply.disabled = !dirty;
	for (const action of actions)
		element<HTMLButtonElement>(`#${action}`).disabled = dirty;
	try {
		const preview = dirty ? new Session(mode, draft) : session;
		const result = preview.total;
		output.textContent =
			(dirty ? "Draft" : "Applied") +
			" total " +
			(result?.kind === "scalar" ? result.value : "?");
		code.mark(0, "");
	} catch (error) {
		if (!(error instanceof Diagnostic)) throw error;
		apply.disabled = true;
		output.textContent = `Stale · line ${error.line} · ${error.message}`;
		code.mark(error.line, error.message);
	}
}
function showFilter() {
	const folded = session.folded.has("busy");
	element("#filter").textContent = folded
		? ""
		: (session.steps.find((step) => step.id === "busy")?.value ?? "");
	element("#fold").textContent = folded ? "Expand filter" : "Fold filter";
}
function refresh() {
	const node = session.steps.find((step) => step.id === "minimum");
	minimum.value = node?.value ?? "";
	name.value = node?.name ?? "";
	code.write(session.source);
	showFilter();
	inspect();
}
function action(id: string, run: () => void) {
	element(`#${id}`).onclick = () => {
		try {
			run();
			refresh();
		} catch (e) {
			output.textContent = String(e);
		}
	};
}
action("apply", () => session.apply(code.read()));
action("discard", () => {});
action("edit", () =>
	session.edit(minimum.valueAsNumber, name.value || undefined),
);
action("undo", () => session.undo());
action("redo", () => session.redo());
action("reload", () => {
	session = Session.reopen(mode, session.save());
});
element("#fold").onclick = () => {
	if (!session.folded.delete("busy")) session.folded.add("busy");
	showFilter();
};
element("#select").onclick = () => {
	const lines = code.read().split("\n");
	const index = lines.findIndex((line) => /^\s*\w+\s*=\s*\d+/.test(line));
	if (index >= 0) code.select(index + 1);
};
refresh();
Object.assign(window, { readSource: code.read, markerLines: code.markerLines });
document.body.dataset.ready = String(performance.now());
