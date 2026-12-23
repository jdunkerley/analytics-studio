import {
	argumentChoices,
	booleanArgument,
	feedPort,
	type GraphSnapshot,
	missingArguments,
	type Operation,
	type PortRef,
	refreshFeed,
} from "@analytics-studio/sdk";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Calls } from "./calls";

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

type Parameter = Operation["arguments"][number];
export function ArgumentWidget({
	argument: a,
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
			? argumentChoices(a, choiceGraph, consumer)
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
		if (!submitted || disabled) return;
		setSubmitted(undefined);
		// Restoring a feed removes the field that submitted it.
		const removed = submitted === "field" && !field.current;
		if (
			(error || rejected || existing || removed) &&
			document.activeElement === document.body
		)
			(submitted === "selector" || removed ? selector : field).current?.focus();
	}, [submitted, disabled, error, rejected, existing]);
	// A label can be reassigned between typing and blur. Keep the output selected at entry time.
	const typedPort = useRef<PortRef | undefined>(undefined);
	// Rediscovery may rename the current feed while its replacement is being typed.
	const selected = a.choices.includes(value);
	// An empty field over a feed keeps the connection, except where empty text is a value.
	const unfilled = (raw: string) => selected && !raw && kind !== "string";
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
	if (!selected && /[\r\n]/.test(text))
		return (
			<>
				<pre>{text}</pre>
				<span>Edit multiline expressions in Code.</span>
			</>
		);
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
	const select =
		a.outputChoicePrefix !== undefined ||
		a.choices.length > 0 ||
		a.editor === "feed";
	const literal = a.editor !== "feed" && (!select || a.literal);
	const placeholder = literal ? "Enter a value" : "Connect an output";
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
			{select && (
				<select
					ref={selector}
					{...attrs}
					onFocus={() => expand(true)}
					onBlur={() => expand(false)}
					value={!typing && choices.includes(entry) ? entry : ""}
					onChange={(e) => {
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
						{placeholder}
					</option>
					{choices.map((v) => (
						<option key={v} value={v}>
							{v === placeholder ? "\\" + v : choiceLabel(v)}
						</option>
					))}
				</select>
			)}
			{typing &&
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
							if (disabled) return;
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
	if (!c || !actions) return null;
	const args = c.op.arguments;
	const hidden = (i: number) =>
		args[i]?.optional && !c.values[i] && !shown.includes(i);
	const disabled = actions.blocked || !!c.stale;
	const hide = (i: number) => show((s) => s.filter((x) => x !== i));
	return (
		<div ref={ref} className="flex flex-wrap items-center gap-2 text-sm py-1">
			{args.map((a, i) =>
				hidden(i) ? null : (
					<div
						key={a.label}
						data-index={i}
						data-input={a.portId ?? a.label}
						data-anchor={!c.existing ? a.label : undefined}
						className="flex flex-wrap items-center gap-1 max-w-full"
					>
						<span>{a.label}</span>
						<ArgumentWidget
							key={id}
							argument={a}
							consumer={id}
							choiceGraph={c.choiceGraph}
							rejected={!!c.error}
							existing={c.existing}
							value={c.values[i] ?? ""}
							disabled={disabled}
							cancel={() => {
								const restored = actions.cancelArgument(c, i);
								if (a.optional && !(restored ? restored.value : c.values[i])) {
									focus.current = -1;
									hide(i);
								}
							}}
							commit={(v) => actions.change(c, i, v)}
						/>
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
				),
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
						if (e.target.value !== c.name) actions.rename(c, e.target.value);
					}}
				/>
			)}
			{actions.drafts.includes(c) && (
				<button
					type="button"
					className="disclosure"
					disabled={actions.blocked}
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
