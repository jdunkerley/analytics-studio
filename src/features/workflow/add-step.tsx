import {
	type ComponentDescriptor,
	DiscoveryCursor,
	type DiscoveryResult,
	type GraphSnapshot,
	type PortRef,
	type StudioSession,
	singleOutput,
} from "@analytics-studio/sdk";
import {
	type Ref,
	type RefObject,
	useContext,
	useEffect,
	useEffectEvent,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { ProblemAlert, useProblem } from "@/ui/problem";
import { Calls } from "./calls";
import { CardForm } from "./card-form";
import { ComponentBrowser, useAnchor } from "./component-browser";
import type { CardEdits } from "./graph-edit";
import { PlusButton } from "./plus-button";
import { useStudio } from "./studio";
import { nothingFocused } from "./window-focus";

/** A picker can offer one component for several outputs. */
const idOf = ({ key, producer }: ComponentDescriptor) =>
	JSON.stringify([key, producer?.nodeId, producer?.portId]);
function choicesFor(result: DiscoveryResult) {
	if (result.kind === "components") return result.components;
	throw Error(
		result.kind === "unavailable"
			? result.message
			: "Workflow changed. Try again.",
	);
}
function contextFor(graph: GraphSnapshot, producer?: string, target?: PortRef) {
	if (target) return { kind: "insert" as const, target };
	return producer
		? { kind: "append" as const, producer: singleOutput(graph, producer) }
		: { kind: "source" as const };
}
/** The button that adds a card, on its own or from an output, and its picker. */
export function AddStep({
	session,
	trigger,
	producer,
	connect,
	disabled,
}: {
	session: StudioSession;
	producer?: string;
	connect?: () => void;
	trigger: RefObject<HTMLButtonElement | null>;
	disabled: boolean;
}) {
	const { graph, capabilities, connection } = useStudio(session);
	const unfinished = useContext(CardForm).reason;
	const picker = useRef<PickerHandle>(null);
	const { nodes } = graph;
	const offer = producer ? capabilities.append : capabilities.createSource;
	return (
		<>
			<PlusButton
				ref={trigger}
				aria-label={
					producer
						? "Add step from " + nodes.find((n) => n.id === producer)?.name
						: nodes.length
							? "Add source"
							: undefined
				}
				className={
					producer
						? "output-add"
						: nodes.length
							? "disclosure disabled:opacity-50"
							: "rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
				}
				disabled={connection !== "open" || disabled}
				reason={
					unfinished ??
					(connect || offer === true || !offer ? undefined : offer.unavailable)
				}
				title={connect && "Drag to an input or click to browse"}
				onClick={() => {
					if (trigger.current) picker.current?.(trigger.current);
				}}
			>
				{producer ? "+" : nodes.length ? "+ Source" : "Add source"}
			</PlusButton>
			<ComponentPicker
				ref={picker}
				session={session}
				producer={producer}
				connect={connect}
			/>
		</>
	);
}
/** Opens beside a button. A target asks for steps to insert on that input. */
export type PickerHandle = (from: HTMLButtonElement, target?: PortRef) => void;

/** Browse the components that fit a place, and add one there. */
export function ComponentPicker({
	ref,
	session,
	producer,
	connect,
	act,
	inserted,
}: {
	ref: Ref<PickerHandle>;
	session: StudioSession;
	producer?: string;
	connect?: () => void;
	/** Commits an insertion. */
	act?: CardEdits["act"];
	/** Hears that a step was inserted into this graph. */
	inserted?: (before: GraphSnapshot) => void;
}) {
	const calls = useContext(Calls);
	const { graph, connection, pending, draft } = useStudio(session);
	const disconnected = connection !== "open";
	const anchor = useRef<HTMLButtonElement>(null);
	const [target, aim] = useState<PortRef>();
	// An insertion runs with the picker open, so that a refusal can be explained there.
	const [inserting, setInserting] = useState(false);
	const [refusal, refuse] = useProblem();
	// Nothing answers while a write or a draft blocks edits. The menu waits as it is.
	const paused = !!pending || !!draft || inserting;
	const [loading, setLoading] = useState(false);
	const { revision } = graph;
	const openedAt = useRef(revision);
	const dialog = useRef<HTMLDialogElement>(null);
	// A native close event can arrive after the same dialog has reopened.
	const [opening, setOpening] = useState<number>();
	const open = opening !== undefined;
	const [choice, choose] = useState<ComponentDescriptor>();
	const [error, report] = useState("");
	const [menu, setMenu] = useState<readonly ComponentDescriptor[]>([]);
	// Present when the backend can search beyond the initial menu.
	const [version, setVersion] = useState<number>();

	const [keys, setKeys] = useState<readonly string[]>();
	const [text, setText] = useState("");
	// A new object also retries the same page.
	const [request, requestPage] = useState({ offset: 0 });
	const { offset } = request;
	const [extra, setExtra] = useState<{
		version: number;
		text: string;
		options: readonly ComponentDescriptor[];
		next?: number;
		status?: string;
		firstAdded?: string;
	}>();
	const page =
		extra?.version === version && extra?.text === text ? extra : undefined;
	function resetSearch() {
		setKeys(undefined);
		setText("");
		requestPage({ offset: 0 });
		setExtra(undefined);
	}
	const lastQuery = useRef<
		| {
				opening: number;
				producer?: string;
				graph: GraphSnapshot;
				session: StudioSession;
				version?: number;
				menu: readonly ComponentDescriptor[];
		  }
		| undefined
	>(undefined);
	/** What the last query was about, whether or not it was answered. */
	const asked = useRef<readonly unknown[]>([]);
	const clearSearch = useEffectEvent(resetSearch);
	const [browsing, browse] = useState(false);
	const [updating, setUpdating] = useState(false);
	// The user could act on the picker before its components came.
	const waited = useRef(false);
	useEffect(() => {
		if (opening === undefined || paused) return;
		const last = lastQuery.current;
		const preserve =
			last?.opening === opening &&
			last.producer === producer &&
			last.session === session &&
			last.graph.graphId === graph.graphId &&
			last.graph.revision === graph.revision;
		// An edit that was refused has changed nothing.
		if (preserve && last.graph === graph) return;
		const place = [session, opening, producer, graph.graphId, graph.revision];
		const again = place.every((part, i) => part === asked.current[i]);
		asked.current = place;
		let retry: ReturnType<typeof setTimeout> | undefined;
		const cursor = new DiscoveryCursor(session, () => session.read().graph);
		// Whether the browser has not drawn anything since the picker opened.
		let unseen = false;
		async function load() {
			let result: Awaited<ReturnType<typeof cursor.query>>;
			let failure: string | undefined;
			try {
				result = await cursor.query(contextFor(graph, producer, target));
				if (result?.kind === "unavailable" && result.retryable && active) {
					retry = setTimeout(() => {
						retry = undefined;
						if (active) void load();
					}, 1000);
					return;
				}
				if (result) choicesFor(result);
			} catch (reason) {
				// A card without exactly one output fails before the query is sent, while React
				// still runs this effect. It cannot draw anything until that is over.
				await null;
				failure =
					reason instanceof Error ? reason.message : "Components unavailable.";
			}
			clearTimeout(shown);
			if (!active) return;
			const settle = () => {
				if (failure !== undefined) fail(failure);
				else if (result) adopt(result);
				setLoading(false);
				setUpdating(false);
			};
			// Outside a user's event React would draw the picker without its components first.
			if (unseen) flushSync(settle);
			else settle();
		}
		function adopt(result: DiscoveryResult) {
			const next = choicesFor(result);
			const nextVersion =
				result.kind === "components" ? result.version : undefined;
			const before = lastQuery.current;
			// Search results stay valid until the suggestions change.
			const sameSearch =
				nextVersion !== undefined && before?.version === nextVersion;
			lastQuery.current = {
				opening: opening as number,
				producer,
				graph,
				session,
				version: nextVersion,
				menu: next,
			};
			report("");
			if (next.length || nextVersion !== undefined) browse(true);
			setMenu(next);
			setVersion(nextVersion);
			if (!sameSearch) requestPage({ offset: 0 });
			choose((previous) => {
				if (!previous) return;
				const same = (o: ComponentDescriptor) => idOf(o) === idOf(previous);
				const found = next.find(same);
				if (!found)
					return sameSearch && !before?.menu.some(same) ? previous : undefined;
				return found.unavailable ? found : undefined;
			});
		}
		function fail(message: string) {
			choose(undefined);
			setMenu([]);
			setVersion(undefined);
			// The next successful refresh repeats the search from its start.
			requestPage({ offset: 0 });
			setExtra(undefined);
			// Without components the search field goes too, and what was typed in it.
			if (!lastQuery.current) clearSearch();
			report(message);
		}
		let active = true;
		setUpdating(true);
		if (!preserve) {
			browse(false);
			setLoading(true);
			setMenu([]);
			setVersion(undefined);
			choose(undefined);
			// Text that was typed before the first answer is still in the search field.
			if (!again) clearSearch();
			lastQuery.current = undefined;
			unseen = true;
		}
		report("");
		// Components that are here before the browser can deliver another key need no waiting.
		// Otherwise the user starts on Connect, and an Enter meant for it must reach it. A
		// picker without Connect is in search already.
		const shown = preserve
			? undefined
			: setTimeout(() => {
					unseen = false;
					if (waited.current) return;
					waited.current = true;
					dialog.current?.querySelector<HTMLElement>(".connect-input")?.focus();
				});
		void load();
		return () => {
			active = false;
			clearTimeout(retry);
			clearTimeout(shown);
			cursor.cancel();
		};
	}, [session, graph, opening, producer, target, paused]);
	/** The search that the results on show answer. */
	const answered = useRef<readonly unknown[]>([]);
	useEffect(() => {
		const { offset } = request;
		const search = [session, version, text, keys, request];
		if (
			opening === undefined ||
			(!text && !keys?.length) ||
			version === undefined ||
			disconnected ||
			paused ||
			search.every((part, i) => part === answered.current[i])
		)
			return;
		const searched = version;
		let cursor: DiscoveryCursor | undefined;
		let active = true;
		async function load() {
			// Refreshed controls replace the graph without invalidating a search.
			const read = () => session.read().graph;
			cursor = new DiscoveryCursor(session, read);
			try {
				const result = await cursor.query(
					contextFor(read(), producer, target),
					{ text, offset, version, keys },
				);
				if (!active || !result) return;
				if (result.kind === "conflict") {
					setExtra({
						version: searched,
						text,
						options: [],
						status: "Suggestions changed. Reopen the picker.",
					});
					return;
				}
				const found = choicesFor(result);
				answered.current = search;
				setExtra((previous) => ({
					version: searched,
					text,
					options: [...(offset ? (previous?.options ?? []) : []), ...found],
					next: result.kind === "components" ? result.next : undefined,
					firstAdded: offset && found[0] ? idOf(found[0]) : undefined,
				}));
			} catch (reason) {
				if (active)
					setExtra((previous) => ({
						version: searched,
						text,
						options: offset ? (previous?.options ?? []) : [],
						next: offset,
						status:
							reason instanceof Error ? reason.message : "Search unavailable.",
					}));
			}
		}
		const timer = setTimeout(() => void load(), 150);
		return () => {
			active = false;
			clearTimeout(timer);
			cursor?.cancel();
		};
	}, [
		session,
		opening,
		version,
		producer,
		target,
		disconnected,
		paused,
		text,
		keys,
		request,
	]);
	const searchable = version !== undefined;
	const connecting = !!connect;
	// Without Connect there is only search to start in, so it is there from the start.
	const awaiting = loading && !connecting;
	const browser = browsing || searchable || awaiting;
	useLayoutEffect(() => {
		if (
			!updating &&
			!inserting &&
			browser &&
			!choice &&
			dialog.current?.open &&
			nothingFocused()
		)
			dialog.current
				.querySelector<HTMLInputElement>("input[type=search]")
				?.focus();
	}, [updating, inserting, browser, choice]);
	const options = open ? [...menu, ...(page?.options ?? [])] : [];
	// Discovery can widen an already open dialog. Re-anchor before painting results.
	useAnchor(
		dialog,
		anchor,
		open && (options.length || browser ? "catalogue" : true),
	);
	const onlyConnections = connecting && !options.length && !browser;
	const steps = graph.nodes;
	const receiver = steps.find((n) => n.id === producer);
	const output = receiver?.outputs[0];
	const receiverType = output?.typeName ?? output?.type.split(".").at(-1);
	const consumer = steps.find((n) => n.id === target?.nodeId);
	const wire = consumer?.inputs.find((p) => p.id === target?.portId)?.binding;
	/** The step before the place of an insertion. */
	const before =
		wire?.kind === "connection"
			? steps.find((n) => n.id === wire.source.nodeId)
			: undefined;
	const place =
		target && `Insert between ${before?.name} and ${consumer?.name}`;
	async function insert(component: ComponentDescriptor, target: PortRef) {
		if (inserting || !act) return;
		setInserting(true);
		refuse();
		const done = await act(
			{
				kind: "insert",
				target,
				operationId: component.key,
				values: component.defaults,
			},
			graph,
			(reason) => {
				if (!dialog.current?.open) return false;
				// The picker asks again if the graph has moved on, so that the user can try again.
				openedAt.current = session.read().graph.revision;
				refuse(reason);
				return true;
			},
			anchor.current,
		);
		if (done) {
			// A browser can force the picker shut, and the user can have gone on since. Closing
			// it returns the focus to the button that opened it, which is nowhere new.
			const stayed =
				dialog.current?.open ||
				nothingFocused() ||
				document.activeElement === anchor.current;
			dialog.current?.close();
			if (stayed) inserted?.(graph);
		}
		setInserting(false);
	}
	useImperativeHandle(ref, () => (from, target) => {
		anchor.current = from;
		aim(target);
		report("");
		refuse();
		setMenu([]);
		setLoading(true);
		waited.current = false;
		browse(false);
		setVersion(undefined);
		resetSearch();
		lastQuery.current = undefined;
		openedAt.current = session.read().graph.revision;
		setOpening((previous) => (previous ?? 0) + 1);
		choose(undefined);
		dialog.current?.showModal();
	});
	useLayoutEffect(() => {
		const panel = dialog.current;
		if (!open || !panel?.open || (loading && connecting)) return;
		const { activeElement } = document;
		// Late components leave the focus where the user has it.
		if (
			waited.current &&
			!choice &&
			panel.contains(activeElement) &&
			activeElement !== panel
		)
			return;
		const start = panel.querySelector<HTMLElement>(
			choice
				? ".back"
				: onlyConnections
					? ".connect-input"
					: "input[type=search]",
		);
		(start ?? panel.querySelector<HTMLElement>(".picker-cancel"))?.focus();
	}, [open, choice, onlyConnections, loading, connecting]);
	return (
		<dialog
			ref={dialog}
			aria-label={place ?? "Add step"}
			onCancel={(event) => {
				if (inserting) event.preventDefault();
			}}
			onClose={(event) => {
				if (event.currentTarget.open) return;
				choose(undefined);
				setOpening(undefined);
			}}
			className="component-panel"
		>
			<h2 className="picker-heading mb-4 text-lg font-semibold">
				{choice?.label ??
					place ??
					(onlyConnections ? (
						"Connect an output"
					) : steps.length ? (
						producer ? (
							<>
								Add a step <span>from</span> <b>{receiver?.name}</b>
								{receiverType && <span> · {receiverType}</span>}
							</>
						) : (
							"Add a step"
						)
					) : (
						"Choose a source"
					))}
			</h2>
			{open && (
				<div hidden={!!choice}>
					{connect && (
						<button
							type="button"
							className="connect-input"
							onClick={() => {
								dialog.current?.close();
								connect();
							}}
						>
							Connect {receiver?.name} to an input…
						</button>
					)}
					{!choice && error && <p role="alert">{error}</p>}
					<ProblemAlert problem={refusal} />
					{loading && !awaiting && <p role="status">Loading components…</p>}
					{!loading && !error && !browser && !options.length && !connect && (
						<p role="alert">No compatible operations available.</p>
					)}
					{!onlyConnections && (options.length > 0 || browser) && (
						<ComponentBrowser
							// Another graph starts another search.
							key={revision}
							loading={awaiting}
							disabled={inserting}
							failed={!!error && !searchable && !menu.length}
							initialCount={menu.length}
							firstAdded={page?.firstAdded}
							paging={!disconnected && !page?.status && page?.next === offset}
							onSearch={(value, saved) => {
								if (text === value && keys === saved) return;
								setKeys(saved);
								setText(value);
								requestPage({ offset: 0 });
								setExtra(undefined);
							}}
							searchStatus={
								disconnected
									? "Search disconnected. Reopen the project."
									: searchable && (text || keys?.length)
										? !page
											? "Searching…"
											: page.status
										: undefined
							}
							more={
								!disconnected && page?.next !== undefined
									? () => {
											setExtra({ ...page, status: undefined });
											requestPage({ offset: page.next ?? 0 });
										}
									: undefined
							}
							entries={options.map((op) => {
								const parent = steps.find(
									(s) => s.id === op.producer?.nodeId,
								)?.name;
								return {
									id: idOf(op),
									name:
										producer || !parent
											? op.label
											: op.label + " · from " + parent,
									label: op.label + (parent ? " · from " + parent : ""),
									component: op,
									inputs: [
										before?.name,
										op.arguments
											.map((a) =>
												a.type
													? `${a.label}: ${a.type}${a.defaultExpression ? ` = ${a.defaultExpression}` : ""}`
													: a.label,
											)
											.join(", "),
									]
										.filter(Boolean)
										.join(" · "),
									select: () => {
										if (updating) {
											report("Refreshing components. Try again shortly.");
											return;
										}
										if (
											disconnected ||
											openedAt.current !== revision ||
											calls?.blocked
										) {
											report("Workflow changed. Choose again.");
											return;
										}
										if (target && !op.unavailable) {
											void insert(op, target);
											return;
										}
										if (calls && !op.unavailable) {
											dialog.current?.close();
											calls.start(op);
											return;
										}
										choose(op);
									},
								};
							})}
						/>
					)}
				</div>
			)}
			{choice && (
				<div>
					<p role="alert">{choice.unavailable}</p>
					<p>
						{choice.qualifiedName} → {choice.result}
					</p>
					{choice.receiverType && <p>On {choice.receiverType}</p>}
					{choice.arguments.map((a) => (
						<p key={a.label}>
							{a.label} · {a.type}{" "}
							{a.choices.length > 0 && <span>{a.choices.join(", ")}</span>}{" "}
							{a.defaultExpression && (
								<span>Default · {a.defaultExpression}</span>
							)}
						</p>
					))}
					{choice.documentation && (
						<>
							<h3>Documentation</h3>
							<p className="whitespace-pre-wrap">{choice.documentation}</p>
						</>
					)}
					<button
						type="button"
						className="back disclosure"
						onClick={() => choose(undefined)}
					>
						Back
					</button>
				</div>
			)}
			<button
				type="button"
				aria-label="Cancel"
				className="disclosure mt-3 picker-cancel"
				disabled={inserting}
				onClick={() => dialog.current?.close()}
			>
				{open && !choice && (options.length > 0 || browser) ? "×" : "Cancel"}
			</button>
		</dialog>
	);
}
