import {
	type ArgumentControl,
	type ArgumentForm,
	argumentChoices,
	booleanArgument,
	type CallDraft,
	type ComponentDescriptor,
	type ControlRequest,
	type FormSelection,
	feedPort,
	type GraphSnapshot,
	missingArguments,
	type PortRef,
	refreshFeed,
	type StudioSession,
	selectedFile,
} from "@analytics-studio/sdk";
import {
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Calls } from "./calls";
import { nothingFocused, windowLeft } from "./window-focus";

// Preserve the exact option value even when HTML collapses whitespace in a label.
function choiceLabel(v: string) {
	return v
		.replace(/[\\␠↵␍⇥␌]/g, (marker) => "\\" + marker)
		.replace(/^ +| +$| {2,}|[\r\n\t\f]/g, (space) =>
			space
				.replaceAll(" ", "␠")
				.replaceAll("\n", "↵")
				.replaceAll("\r", "␍")
				.replaceAll("\t", "⇥")
				.replaceAll("\f", "␌"),
		)
		.replace(
			/(?! )[\p{Z}\p{Cc}\p{Cf}]/gu,
			(ch) => "\\u{" + ch.codePointAt(0)?.toString(16).toUpperCase() + "}",
		);
}

function stringToken(token: string) {
	try {
		return typeof JSON.parse(token) === "string";
	} catch {
		return false;
	}
}
type Parameter = ComponentDescriptor["arguments"][number];
function mergeChoices(
	values: readonly string[],
	labels?: ReadonlyMap<string, string>,
) {
	return labels?.size ? [...new Set([...values, ...labels.keys()])] : values;
}
const noLiveChoices: ReadonlyMap<string, string> = new Map();
function choiceLabels(
	a: Parameter,
	editor: ArgumentControl["editor"] | undefined,
) {
	return editor?.kind === "single" &&
		a.editor !== "feed" &&
		(a.widget !== "string" || a.editor === "text") &&
		!["date", "time", "datetime"].includes(a.widget ?? "") &&
		a.widget !== "password" &&
		a.widget !== "boolean"
		? new Map(
				editor.choices
					.filter(
						(o) =>
							!o.parameters.length &&
							o.value &&
							!a.feeds?.includes(o.value) &&
							(a.editor !== "text" || stringToken(o.value)),
					)
					.map((o) => [o.value, o.label]),
			)
		: undefined;
}
export function ArgumentWidget({
	argument: a,
	createdChoice,
	refreshing,
	waitingForOptions,
	labels,
	consumer,
	choiceGraph,
	rejected,
	existing,
	value,
	disabled,
	commit,
	cancel,
}: {
	argument: Parameter;
	createdChoice?: string;
	refreshing?: boolean;
	waitingForOptions?: boolean;
	labels?: ReadonlyMap<string, string>;
	consumer?: string;
	choiceGraph?: GraphSnapshot;
	rejected?: boolean;
	existing?: boolean;
	value: string;
	disabled: boolean;
	commit: (v: string) => void;
	cancel: () => void;
}) {
	const [expanded, expand] = useState(false);
	// A rejected output is only among the deferred choices, so keep them loaded.
	const deferred =
		rejected &&
		a.outputChoicePrefix !== undefined &&
		!a.choices.includes(value);
	const choices =
		expanded || deferred
			? mergeChoices(argumentChoices(a, choiceGraph, consumer), labels)
			: a.choices;
	const kind =
		value &&
		a.widget &&
		["time", "date", "datetime"].includes(a.widget) &&
		/Z$|[+-]\d\d:\d\d$|\.\d{4}/.test(value)
			? "expression"
			: (a.widget ?? (a.editor === "text" ? "string" : "expression"));
	const text =
		kind === "password"
			? ""
			: kind === "string" && value && !a.feeds?.includes(value)
				? JSON.parse(value)
				: value;
	const [entry, set] = useState<string>(kind === "password" ? "" : text);
	const [editingLiteral, editLiteral] = useState(!a.choices.includes(value));
	const [error, report] = useState("");
	const dirty = useRef(false);
	const edits = useContext(Calls)?.trackInline;
	const [unsubmitted, mark] = useState(false);
	useLayoutEffect(() => {
		if (!unsubmitted || !edits) return;
		edits((n) => n + 1);
		return () => edits((n) => n - 1);
	}, [edits, unsubmitted]);
	const field = useRef<HTMLInputElement>(null);
	const selector = useRef<HTMLSelectElement>(null);
	const [submitted, setSubmitted] = useState<"field" | "selector">();
	useLayoutEffect(() => {
		if (
			!submitted ||
			disabled ||
			(submitted === "selector" && refreshing && !selector.current)
		)
			return;
		setSubmitted(undefined);
		// Restoring a feed removes the field that submitted it.
		const removed = submitted === "field" && !field.current;
		if ((error || rejected || existing || removed) && nothingFocused())
			(submitted === "selector" || removed
				? (selector.current ?? field.current)
				: field.current
			)?.focus();
	}, [submitted, disabled, error, rejected, existing, refreshing]);
	// Disabling a focused control can move focus away without a blur event.
	useLayoutEffect(() => {
		if (!disabled && document.activeElement !== selector.current) expand(false);
	}, [disabled]);
	// A label can be reassigned between typing and blur. Keep the output selected at entry time.
	const typedPort = useRef<PortRef | undefined>(undefined);
	// Rediscovery may rename the current feed while its replacement is being typed.
	const selected = a.choices.includes(value);
	// An empty field over a feed keeps the connection, except where empty text is a value.
	const unfilled = (raw: string) => selected && !raw && kind !== "string";
	const lastChoice = useRef<string | undefined>(undefined);
	useLayoutEffect(() => {
		if (labels?.has(value)) lastChoice.current = value;
		else if (lastChoice.current !== value) lastChoice.current = undefined;
	}, [value, labels]);
	const missingChoice =
		!!value &&
		(lastChoice.current === value || createdChoice === value) &&
		labels &&
		!selected;
	useLayoutEffect(() => {
		if (dirty.current || (selected && field.current?.matches(":focus"))) return;
		typedPort.current = undefined;
		mark(false);
		set(text);
		editLiteral(!selected);
		report("");
	}, [text, selected]);
	const attrs = {
		onKeyDown: (e: React.KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				dirty.current = false;
				mark(false);
				typedPort.current = undefined;
				set(text);
				editLiteral(!selected);
				report("");
				if (selected || rejected) selector.current?.focus();
				cancel();
			}
		},
		"aria-label": a.label,
		disabled,
		className:
			"min-w-0 rounded-md border border-line bg-[var(--surface)] px-2 py-1",
	};
	const multiline = !selected && /[\r\n]/.test(text);
	if (kind === "password")
		return (
			<>
				<input
					{...attrs}
					type="password"
					autoComplete="off"
					value=""
					readOnly
					disabled
				/>
				<span>Secure binding unavailable</span>
			</>
		);
	const booleanControl = kind === "boolean" && (
		<>
			<input
				{...attrs}
				aria-label={a.choices.length ? a.label + " value" : a.label}
				type="checkbox"
				checked={entry === booleanArgument.true}
				ref={(el) => {
					if (el) el.indeterminate = !entry;
				}}
				onChange={(e) =>
					commit(
						e.target.checked ? booleanArgument.true : booleanArgument.false,
					)
				}
			/>
			{!entry && (
				<button
					type="button"
					disabled={disabled}
					className="disclosure"
					aria-label={"Set " + a.label + " to false"}
					onKeyDown={attrs.onKeyDown}
					onClick={() => commit(booleanArgument.false)}
				>
					False
				</button>
			)}
		</>
	);
	if (booleanControl && !a.choices.length) return booleanControl;
	// A generation can pass through a failed or unavailable reply before it is ready.
	// Leave a focused selector mounted, without carrying forward obsolete choices.
	const emptyFocused =
		expanded &&
		a.editor !== "feed" &&
		a.outputChoicePrefix === undefined &&
		!choices.length;
	const busy = waitingForOptions || (emptyFocused && refreshing);
	const select =
		emptyFocused ||
		waitingForOptions ||
		a.outputChoicePrefix !== undefined ||
		a.choices.length > 0 ||
		a.editor === "feed";
	const literal = a.editor !== "feed" && (!select || a.literal);
	const placeholder = literal ? "Enter a value" : "Connect an output";
	// A wide table can repeat a thousand columns in every picker on a card.
	const options =
		!expanded && labels && labels.size > longList
			? choices.filter((v) => v === value || v === entry)
			: choices;
	// Only an unprefixed feed can share its spelling with a literal.
	const typing =
		literal &&
		editingLiteral &&
		!(a.outputChoicePrefix !== undefined && choices.includes(entry));
	const type =
		kind === "integer" || kind === "float"
			? "number"
			: kind === "datetime"
				? "datetime-local"
				: kind === "date" || kind === "time"
					? kind
					: "text";
	return (
		<>
			{multiline && (
				<>
					<pre>{text}</pre>
					<span>Edit multiline expressions in Code.</span>
				</>
			)}
			{missingChoice && (
				<span role="status">Saved choice no longer available.</span>
			)}
			{select && (
				<select
					ref={selector}
					aria-busy={busy}
					aria-disabled={waitingForOptions || emptyFocused}
					{...attrs}
					onFocus={() => expand(true)}
					onBlur={() => expand(false)}
					value={
						kind === "string" && selected && !editingLiteral
							? value
							: !typing && choices.includes(entry)
								? entry
								: ""
					}
					onChange={(e) => {
						if (waitingForOptions || emptyFocused) return;
						const v = e.target.value;
						typedPort.current = undefined;
						editLiteral(!v);
						mark(false);
						report("");
						dirty.current = false;
						set(v);
						if (v) {
							if (document.activeElement === e.currentTarget)
								setSubmitted("selector");
							commit(v);
						}
					}}
				>
					<option value="" disabled={!literal && selected}>
						{busy
							? "Refreshing choices…"
							: emptyFocused
								? "Choices unavailable"
								: placeholder}
					</option>
					{!waitingForOptions &&
						options.map((v) => (
							<option key={v} value={v}>
								{v === placeholder && !labels?.has(v)
									? "\\" + v
									: choiceLabel(labels?.get(v) ?? v)}
							</option>
						))}
				</select>
			)}
			{typing &&
				!multiline &&
				(booleanControl || (
					<input
						ref={field}
						{...attrs}
						aria-label={select ? a.label + " expression" : a.label}
						type={type}
						step={
							kind === "integer"
								? 1
								: type === "number" ||
										type === "time" ||
										type === "datetime-local"
									? "any"
									: undefined
						}
						value={entry}
						placeholder={a.defaultExpression ?? a.type}
						onInput={(e) => {
							// Browsers can expose an incomplete number as an unchanged empty string.
							// React then skips onChange when it is typed and when it is cleared.
							const raw = e.currentTarget.value;
							if (e.currentTarget.validity.badInput) {
								dirty.current = true;
								mark(true);
							} else if (raw === entry && (raw === text || unfilled(raw))) {
								dirty.current = false;
								mark(false);
								report("");
							}
						}}
						onChange={(e) => {
							const raw = e.target.value;
							if (
								kind === "expression" &&
								choiceGraph &&
								raw.trim() !== entry.trim()
							)
								typedPort.current = feedPort(choiceGraph, a, raw);
							const bad = e.target.validity.badInput;
							dirty.current = bad || !unfilled(raw);
							mark(bad || (raw !== text && !unfilled(raw)));
							report("");
							set(e.target.value);
						}}
						onKeyDown={(e) => {
							attrs.onKeyDown(e);
							if (e.key === "Enter") {
								e.preventDefault();
								if (rejected && value && entry === text) {
									setSubmitted("field");
									dirty.current = false;
									commit(value);
									return;
								}
								dirty.current =
									(kind === "string" && !value) ||
									(entry !== text && !unfilled(entry)) ||
									e.currentTarget.validity.badInput;
								setSubmitted("field");
								e.currentTarget.blur();
							}
						}}
						onBlur={(e) => {
							if (disabled || windowLeft()) return;
							if (!dirty.current) {
								// Keep a rejected draft until it is changed or cancelled.
								if (selected && !error) {
									mark(false);
									typedPort.current = undefined;
									set(text);
									editLiteral(false);
								}
								return;
							}
							dirty.current = false;
							if (
								(kind === "integer" && !/^-?\d+$/.test(entry)) ||
								!e.target.validity.valid ||
								(!entry && kind !== "string")
							) {
								report("Enter a valid value.");
								return;
							}
							let next = kind === "string" ? JSON.stringify(entry) : entry;
							if (typedPort.current && choiceGraph) {
								next = refreshFeed(choiceGraph, a, typedPort.current, entry);
								if (!next) {
									report("Connection lost. Choose an output again.");
									return;
								}
								set(next);
							}
							mark(false);
							if (next !== value) commit(next);
							else editLiteral(!selected);
						}}
					/>
				))}
			{error && <span role="alert">{error}</span>}
		</>
	);
}
// Wide tables repeat their columns in every control, so draw long lists on demand.
const longList = 100;
const conditionStyle =
	"min-w-0 max-w-full rounded-md border border-line bg-[var(--surface)] px-2 py-1";
type PendingCondition = {
	label: string;
	form: ArgumentForm;
	selection: FormSelection;
	original: string;
};
function ConditionFields({
	draft,
	set,
	cancel,
	waiting,
	replaces,
	form,
	label,
	disabled,
	commit,
}: {
	draft?: FormSelection;
	set: (selection?: FormSelection) => void;
	cancel: () => void;
	waiting: boolean;
	replaces: boolean;
	form: ArgumentForm;
	label: string;
	disabled: boolean;
	commit: (value: string) => void;
}) {
	const selector = useRef<HTMLSelectElement>(null);
	const [open, setOpen] = useState<number>();
	const current = draft ?? form.selected;
	const choice = form.choices.find((c) => c.value === current?.choice);
	const token = draft && !waiting && form.encode(draft);
	function change(i: number, v: string) {
		if (!current) return;
		set({
			...current,
			values: current.values.map((old, index) => (index === i ? v : old)),
		});
	}
	function apply() {
		if (!token || disabled) return;
		selector.current?.focus();
		set(undefined);
		commit(token);
	}
	return (
		<fieldset
			disabled={disabled}
			className="flex flex-wrap items-center gap-1 min-w-0"
			aria-label={label + " settings"}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					if (draft) {
						set(undefined);
						selector.current?.focus();
					} else cancel();
				}
				if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
					e.preventDefault();
					apply();
				}
			}}
		>
			<select
				className={conditionStyle}
				ref={selector}
				aria-disabled={waiting}
				aria-label={label + " condition"}
				value={current?.choice ?? ""}
				onChange={(e) => {
					if (waiting) return;
					const option = form.choices.find((c) => c.value === e.target.value);
					set(
						option
							? { choice: option.value, values: option.fields.map(() => "") }
							: undefined,
					);
				}}
			>
				<option value="">Choose condition</option>
				{form.choices.map((o) => (
					<option key={o.value} value={o.value}>
						{o.label}
					</option>
				))}
			</select>
			{choice?.fields.map((field, i) => {
				const value = current?.values[i] ?? "";
				const numeric =
					field.numeric && !field.options.some((o) => o.value === value);
				return (
					<span
						className="inline-flex flex-wrap items-center gap-1 max-w-full"
						key={field.name}
					>
						{field.name}
						{field.options.length > 0 && (
							<select
								className={conditionStyle}
								aria-disabled={waiting}
								aria-label={
									label + " " + field.name + (field.numeric ? " source" : "")
								}
								value={numeric ? "" : value}
								onFocus={() => setOpen(i)}
								onBlur={() => setOpen(undefined)}
								onChange={(e) => {
									if (!waiting) change(i, e.target.value);
								}}
							>
								<option value="">{field.numeric ? "Number" : "Choose…"}</option>
								{(field.options.length > longList && open !== i
									? field.options.filter((o) => o.value === value)
									: field.options
								).map((o) => (
									<option key={o.value} value={o.value}>
										{choiceLabel(o.label)}
									</option>
								))}
							</select>
						)}
						{numeric && (
							<input
								type="number"
								readOnly={waiting}
								step="any"
								className={conditionStyle + " w-24"}
								aria-label={label + " " + field.name}
								value={value}
								onChange={(e) => {
									if (!waiting) change(i, e.target.value);
								}}
							/>
						)}
					</span>
				);
			})}
			{draft && replaces && (
				<span role="status">Applying replaces the current expression.</span>
			)}
			{draft && !waiting && !token && draft.values.every(Boolean) && (
				<span role="status">
					Choose available values or enter a decimal number.
				</span>
			)}
			{draft && (
				<button
					type="button"
					className="disclosure"
					onClick={() => {
						set(undefined);
						selector.current?.focus();
					}}
					aria-label={"Cancel " + label}
				>
					Cancel
				</button>
			)}
			{draft && (
				<button
					type="button"
					className="disclosure"
					aria-label={"Apply " + label}
					disabled={!token}
					onClick={apply}
				>
					Apply
				</button>
			)}
		</fieldset>
	);
}
function useControls(
	c: CallDraft | undefined,
	lookUp: StudioSession["controls"],
	automatic: boolean,
	disabled: boolean,
	created: boolean,
	version: string,
) {
	const [manual, load] = useState({ attempt: 0, key: "" });
	const { attempt } = manual;
	const [result, set] = useState<{
		key: string;
		queryId: string;
		retryable?: boolean;
		attempt: number;
		items?: readonly ArgumentControl[];
		error?: string;
	}>();
	const graph = c?.choiceGraph;
	const output = c?.op.producer;
	const producer = graph?.nodes.find((n) => n.id === output?.nodeId);
	let key = "";
	let queryId = "";
	if (
		c &&
		graph &&
		output &&
		producer?.outputs.some((p) => p.id === output.portId) &&
		lookUp &&
		!c.stale &&
		c.revision === graph.revision &&
		c.op.component &&
		c.op.arguments.length &&
		!c.op.arguments.some((a) => a.widget === "password")
	) {
		const query: ControlRequest = {
			graphId: graph.graphId,
			revision: graph.revision,
			context: {
				kind: "append",
				producer: output,
				configureNodeId: c.existing ? c.id : undefined,
			},
			controls: {
				key: c.op.component.key,
				...(!c.existing && { draftName: c.name }),
				feeds: c.op.arguments.flatMap((a, i) => {
					const port = feedPort(graph, a, c.values[i] ?? "");
					return port ? [{ name: a.label, nodeId: port.nodeId }] : [];
				}),
			},
		};
		queryId = JSON.stringify(query);
		key = JSON.stringify([queryId, version]);
	}
	const enabled =
		!!key &&
		(manual.key === key ||
			((!c?.existing || created || attempt > 0) && automatic));
	const settled = result?.key === key && result.attempt === attempt;
	useEffect(() => {
		if (settled || !enabled || disabled || !lookUp) return;
		const abort = new AbortController();
		let active = true;
		const fail = (message = "Could not load choices.", retryable = true) => {
			if (active)
				set((old) => ({
					key,
					attempt,
					queryId,
					retryable,
					items: retryable && old?.key === key ? old.items : undefined,
					error: message,
				}));
		};
		let timer: ReturnType<typeof setTimeout> | undefined;
		const ask = (retries: number): Promise<void> =>
			lookUp(JSON.parse(queryId), abort.signal).then((r) => {
				if (!active) return;
				// The engine moved on. A new generation usually restarts this query,
				// but nothing announces a conflict that is already over.
				if (r.kind === "conflict" && retries) {
					timer = setTimeout(() => {
						ask(retries - 1).catch(() => fail());
					}, 1000);
					return;
				}
				if (r.kind === "controls")
					set((old) => ({
						key,
						attempt,
						queryId,
						items: r.arguments.map((item) => {
							if (
								!item.message ||
								item.editor ||
								item.retryable === false ||
								old?.key !== key
							)
								return item;
							const previous = old.items?.find((a) => a.name === item.name);
							return previous?.editor
								? { ...item, editor: previous.editor }
								: item;
						}),
					}));
				else if (r.kind === "unavailable") fail(r.message, r.retryable);
				else fail();
			});
		ask(5).catch(() => fail());
		return () => {
			active = false;
			clearTimeout(timer);
			abort.abort();
		};
	}, [key, queryId, enabled, disabled, lookUp, attempt, settled]);
	const current =
		key && result?.key === key && result.attempt === attempt
			? result
			: undefined;
	const retry =
		!!current?.error ||
		current?.items?.some((item) => item.message && item.retryable !== false);
	return {
		items: result?.key === key ? result.items : undefined,
		previous:
			enabled && result?.queryId === queryId && result.key !== key
				? result.items
				: undefined,
		retry,
		error: current?.error,
		loading: enabled && !current,
		load:
			key && current?.retryable !== false && (!current?.items || retry)
				? () => load({ key, attempt: attempt + 1 })
				: undefined,
	};
}
/** Leaving a changed argument starts an edit, which disables every control of the canvas
 * before the one that the user moved to has the focus. Give it the focus once the edit has
 * ended, unless the user has turned to something else. */
function useNextFocus(
	pane: React.RefObject<HTMLElement | null>,
	blocked: boolean,
	loading: boolean,
) {
	const tabbed = useRef(false);
	const [next, setNext] = useState<{
		readonly control: HTMLElement;
		readonly argument?: string;
		readonly byTab: boolean;
	}>();
	useLayoutEffect(() => {
		if (!next) return;
		// A click on nothing leaves no control with the focus, but the user has moved on.
		const forget = () => setNext(undefined);
		document.addEventListener("pointerdown", forget, true);
		return () => document.removeEventListener("pointerdown", forget, true);
	}, [next]);
	useLayoutEffect(() => {
		if (!next || blocked) return;
		// By the next frame the browser has moved the focus itself, if nothing was disabled,
		// and the card has the controls that the edit left it with.
		const frame = requestAnimationFrame(() => {
			let target: HTMLElement | undefined = next.control;
			if (!target.isConnected) {
				// The edit can replace the controls of an argument, or load its choices again.
				if (loading) return;
				// Its place can belong to another argument by now, and its port can have another
				// id, so look for it by label.
				const label = target.getAttribute("aria-label");
				const row = [
					...(pane.current?.querySelectorAll<HTMLElement>("[data-argument]") ??
						[]),
				].find((r) => r.dataset.argument === next.argument);
				const controls = [
					...(row?.querySelectorAll<HTMLElement>(
						":is(select,input,button):enabled",
					) ?? []),
				];
				target =
					controls.find((c) => c.getAttribute("aria-label") === label) ??
					controls[0];
			}
			setNext(undefined);
			if (!nothingFocused()) return;
			target?.focus();
			// Tab selects the text of a field, so that typing replaces it.
			if (next.byTab && target instanceof HTMLInputElement) target.select();
		});
		return () => cancelAnimationFrame(frame);
	}, [next, blocked, loading, pane]);
	return {
		onKeyDownCapture(e: React.KeyboardEvent) {
			tabbed.current = e.key === "Tab";
		},
		onBlur({ relatedTarget: control }: React.FocusEvent) {
			const byTab = tabbed.current;
			tabbed.current = false;
			if (!(control instanceof HTMLElement)) return;
			const row = control.closest<HTMLElement>("[data-argument]");
			setNext({
				control,
				argument: pane.current?.contains(row)
					? row?.dataset.argument
					: undefined,
				byTab,
			});
		},
	};
}
export function CardArguments({ id }: { id: string }) {
	const actions = useContext(Calls);
	const [menu, toggle] = useState(false);
	const [shown, show] = useState<number[]>([]);
	const ref = useRef<HTMLDivElement>(null);
	const add = useRef<HTMLButtonElement>(null);
	const focus = useRef<number | undefined>(undefined);
	const c = actions?.list.find((item) => item.id === id);
	useLayoutEffect(() => {
		if (focus.current === -1) {
			add.current?.focus();
			focus.current = undefined;
		}
		if (focus.current !== undefined && shown.includes(focus.current)) {
			ref.current
				?.querySelector<HTMLElement>(
					'[data-index="' +
						focus.current +
						'"] :is(select,input,button):enabled',
				)
				?.focus();
			focus.current = undefined;
		}
	}, [shown]);
	const controls = useControls(
		c,
		actions?.controls,
		!!actions?.authorized,
		!!actions?.blocked,
		!!actions?.created.has(id),
		actions?.controlVersion ?? "",
	);
	const leaving = useNextFocus(ref, !!actions?.blocked, controls.loading);
	const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
	const [pending, stage] = useState<PendingCondition>();
	const setEditing = actions?.setEditingCondition;
	const staging = !!pending;
	useLayoutEffect(() => {
		if (!staging || !setEditing) return;
		setEditing(id);
		return () =>
			setEditing((current) => (current === id ? undefined : current));
	}, [staging, setEditing, id]);
	const known = useRef(new Map<string, string>());
	useLayoutEffect(() => {
		if (!c) return;
		for (const [index, a] of c.op.arguments.entries()) {
			const value = c.values[index] ?? "";
			if (known.current.get(a.label) !== value) known.current.delete(a.label);
			const editor = controls.items?.find(
				(item) => item.name === a.label,
			)?.editor;
			if (
				value &&
				a.editor === "expression" &&
				editor &&
				actions?.argumentForm?.(editor, value)?.selected
			)
				known.current.set(a.label, value);
		}
	});
	const focusCondition = useRef<number | undefined>(undefined);
	useLayoutEffect(() => {
		const index = focusCondition.current;
		if (index === undefined || actions?.blocked || controls.loading) return;
		focusCondition.current = undefined;
		if (nothingFocused())
			ref.current
				?.querySelector<HTMLSelectElement>(
					'[data-index="' + index + '"] fieldset select',
				)
				?.focus();
	});
	const focusLoaded = useRef(false);
	useLayoutEffect(() => {
		if (!focusLoaded.current || controls.loading || actions?.blocked) return;
		focusLoaded.current = false;
		if (!nothingFocused()) return;
		const pane = ref.current;
		const target =
			pane?.querySelector<HTMLElement>("[data-live] select") ??
			pane?.querySelector<HTMLElement>("select,input,button") ??
			pane;
		target?.focus();
	});
	const fileFocus = useRef<HTMLInputElement | null>(null);
	useLayoutEffect(() => {
		const target = fileFocus.current;
		if (!target || actions?.blocked) return;
		fileFocus.current = null;
		if (target.isConnected && nothingFocused()) target.focus();
	});
	if (!actions) return null;
	const cancelPending = pending && (
		<button
			type="button"
			className="disclosure"
			aria-label={"Cancel " + pending.label}
			onClick={() => stage(undefined)}
		>
			Cancel
		</button>
	);
	if (!c)
		return (
			pending && (
				<span role="status">
					{pending.label} is unavailable. {cancelPending}
				</span>
			)
		);
	const args = c.op.arguments;
	const hidden = (i: number) =>
		pending?.label !== args[i]?.label &&
		args[i]?.optional &&
		!c.values[i] &&
		!shown.includes(i);
	const blocked =
		actions.blocked ||
		!!c.stale ||
		(!!actions.editingCondition && actions.editingCondition !== id);
	const disabled = blocked || !!pending;
	const hide = (i: number) => show((s) => s.filter((x) => x !== i));
	return (
		<div
			tabIndex={-1}
			ref={ref}
			{...leaving}
			className="flex flex-wrap items-center gap-2 text-sm py-1"
		>
			{pending && (
				<span role="status">
					Apply or cancel {pending.label} before editing other arguments.
					{!args.some((a) => a.label === pending.label) && cancelPending}
				</span>
			)}
			{args.map((a, i) => {
				const control = controls.items?.find((item) => item.name === a.label);
				const editor = control?.editor;
				const labels = choiceLabels(a, editor);
				const previous = controls.previous?.find(
					(item) => item.name === a.label,
				);
				if (hidden(i)) return null;
				const available = editor ?? previous?.editor;
				const fresh =
					available &&
					a.editor === "expression" &&
					(!a.widget || a.widget === "expression")
						? actions.argumentForm?.(available, c.values[i] ?? "")
						: undefined;
				const staged = pending?.label === a.label ? pending : undefined;
				const value = c.values[i] ?? "";
				const oldFields = staged?.form.choices.find(
					(o) => o.value === staged.selection.choice,
				)?.fields;
				const newFields = fresh?.choices.find(
					(o) => o.value === staged?.selection.choice,
				)?.fields;
				const incompatible =
					!!staged &&
					(staged.original !== value ||
						!newFields ||
						oldFields?.length !== newFields.length ||
						oldFields?.some((f, j) => f.name !== newFields[j]?.name));
				const form = incompatible
					? staged?.form
					: fresh?.choices.length
						? fresh
						: undefined;
				const missing =
					!!value &&
					(fresh?.obsolete || known.current.get(a.label) === value) &&
					controls.items &&
					!control?.message &&
					!fresh?.selected;
				const cancel = () => {
					const restored = actions.cancelArgument(c, i);
					if (a.optional && !(restored ? restored.value : c.values[i])) {
						focus.current = -1;
						hide(i);
					}
				};
				const fileName =
					c.attachment?.index === i
						? c.attachment.file.name
						: c.values[i] === c.op.defaults?.[i]
							? a.file?.name
							: undefined;
				const hasCopy = !!a.file?.name || c.attachment?.index === i;
				const argument = (
					<ArgumentWidget
						createdChoice={actions.created.get(id)?.get(a.label)}
						key={id}
						labels={
							labels ??
							(controls.items && !control?.message ? noLiveChoices : undefined)
						}
						refreshing={controls.loading}
						waitingForOptions={!!choiceLabels(a, previous?.editor)?.size}
						argument={
							labels?.size
								? {
										...a,
										choices: mergeChoices(a.choices, labels),
									}
								: a
						}
						consumer={id}
						choiceGraph={c.choiceGraph}
						rejected={!!c.error}
						existing={c.existing}
						value={c.values[i] ?? ""}
						disabled={disabled}
						cancel={cancel}
						commit={(v) => actions.change(c, i, v, labels?.has(v))}
					/>
				);
				return (
					<div
						key={a.label}
						data-index={i}
						data-live={labels?.size || undefined}
						data-input={a.portId ?? a.label}
						data-argument={a.label}
						data-anchor={!c.existing ? a.label : undefined}
						className="flex flex-wrap items-center gap-1 max-w-full"
					>
						<span>{a.label}</span>
						{missing && (
							<span role="status">Saved condition no longer available.</span>
						)}
						{incompatible && controls.items && !control?.message && (
							<span role="status">
								Condition changed. Cancel and choose again.
							</span>
						)}
						{form && (
							<ConditionFields
								key={id}
								draft={staged?.selection}
								set={(selection) =>
									stage(
										selection
											? { label: a.label, selection, form, original: value }
											: undefined,
									)
								}
								cancel={cancel}
								waiting={
									controls.loading ||
									!editor ||
									!!control?.message ||
									!!controls.error ||
									!!incompatible
								}
								replaces={!!value && !form.selected}
								form={form}
								label={a.label}
								disabled={blocked || (!!pending && !staged)}
								commit={(v) => {
									focusCondition.current = i;
									actions.change(c, i, v);
								}}
							/>
						)}
						{a.file && (
							<>
								<label className="csv-picker">
									<input
										type="file"
										className="sr-only"
										aria-label={
											(fileName ? "Replace CSV for " : "Choose CSV for ") +
											a.label
										}
										accept={a.file.accept}
										onKeyDown={(e) => {
											if (
												e.key === "Escape" &&
												c.existing &&
												c.error &&
												c.attachment?.index === i
											) {
												e.stopPropagation();
												actions.cancelArgument(c, i);
											}
										}}
										disabled={
											disabled || (!!c.attachment && c.attachment.index !== i)
										}
										onChange={(e) => {
											const file = e.currentTarget.files?.[0];
											e.currentTarget.value = "";
											if (file) {
												if (c.existing) fileFocus.current = e.currentTarget;
												actions.change(c, i, selectedFile, false, file);
											}
										}}
									/>
									{fileName ? "Replace CSV" : "Choose CSV"}
								</label>
								{fileName && (
									<span className="truncate max-w-48" title={fileName}>
										{fileName}
									</span>
								)}
							</>
						)}
						{!a.file && a.editor === "expression" ? (
							<details
								open={!form || expanded.has(i) || (!!value && !form.selected)}
								onFocus={(e) => {
									if (
										e.target instanceof HTMLInputElement ||
										e.target instanceof HTMLSelectElement
									)
										setExpanded((previous) => new Set(previous).add(i));
								}}
								onToggle={(e) => {
									if (!e.currentTarget.open)
										setExpanded((previous) => {
											const next = new Set(previous);
											next.delete(i);
											return next;
										});
								}}
							>
								<summary
									hidden={!form}
									className={form ? "disclosure" : undefined}
								>
									Other choices and expression
								</summary>
								<div className="flex flex-wrap items-center gap-1 max-w-full">
									{argument}
								</div>
							</details>
						) : a.file ? (
							<details open={!hasCopy}>
								<summary
									hidden={!hasCopy}
									className={hasCopy ? "disclosure" : undefined}
								>
									Expression
								</summary>
								{argument}
							</details>
						) : (
							argument
						)}
						{control?.message && (
							<span role="alert">
								{a.label} · {control.message}
							</span>
						)}
						{a.optional && (
							<button
								className="disclosure"
								disabled={disabled}
								type="button"
								aria-label={"Remove " + a.label}
								onKeyDown={(e) => {
									if (e.key === "Escape" && !c.values[i]) {
										e.stopPropagation();
										focus.current = -1;
										hide(i);
									}
								}}
								onClick={() => {
									if (!c.values[i]) focus.current = -1;
									hide(i);
									if (c.values[i]) actions.change(c, i, "");
								}}
							>
								×
							</button>
						)}
					</div>
				);
			})}
			{controls.error && <span role="alert">{controls.error}</span>}
			{controls.load && (
				<button
					type="button"
					disabled={blocked}
					aria-disabled={controls.loading}
					className="disclosure"
					onClick={(e) => {
						if (controls.loading) return;
						focusLoaded.current = document.activeElement === e.currentTarget;
						controls.load?.();
					}}
					aria-label={
						(controls.retry ? "Retry choices for " : "Load choices for ") +
						c.name
					}
				>
					{controls.loading
						? "Loading choices…"
						: controls.retry
							? "Retry"
							: "Load choices"}
				</button>
			)}
			{args.some((_, i) => hidden(i)) && (
				<fieldset
					className="relative"
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							toggle(false);
							e.stopPropagation();
							e.currentTarget.querySelector("button")?.focus();
						}
					}}
					onBlur={(e) => {
						if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
					}}
				>
					<button
						type="button"
						className="disclosure"
						ref={add}
						aria-label={"Add argument to " + c.name}
						disabled={disabled}
						aria-expanded={menu}
						onClick={() => toggle(!menu)}
					>
						+
					</button>
					{menu && (
						<div className="absolute top-full left-0 z-20 p-1 rounded-md border border-line bg-[var(--surface)] shadow-lg">
							{args.map(
								(a, i) =>
									hidden(i) && (
										<button
											className="disclosure block"
											title={[a.type, a.defaultExpression]
												.filter(Boolean)
												.join(" = ")}
											type="button"
											key={a.label}
											onClick={() => {
												focus.current = i;
												show([...shown, i]);
												toggle(false);
											}}
										>
											{a.label}
										</button>
									),
							)}
						</div>
					)}
				</fieldset>
			)}
			{!c.existing && (
				<input
					className="w-24 rounded-md border border-line bg-[var(--surface)] px-2"
					aria-label={"Name for " + c.name}
					disabled={disabled}
					defaultValue={c.name}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
						if (e.key === "Escape") {
							e.currentTarget.value = c.name;
							e.currentTarget.blur();
						}
					}}
					onBlur={(e) => {
						if (!windowLeft() && e.target.value !== c.name)
							actions.rename(c, e.target.value);
					}}
				/>
			)}
			{actions.drafts.includes(c) && (
				<button
					type="button"
					className="disclosure"
					disabled={
						actions.blocked ||
						(!!actions.editingCondition && actions.editingCondition !== id)
					}
					aria-label={"Discard " + c.name}
					onClick={() => actions.discard(c)}
				>
					Discard
				</button>
			)}
			{c.error && <p role="alert">{c.error}</p>}
			{actions.pendingId === id ? (
				<span>Updating…</span>
			) : (
				missingArguments(c.op, c.values).length > 0 && (
					<span>Missing {missingArguments(c.op, c.values).join(", ")}</span>
				)
			)}
		</div>
	);
}
