import {
	type ComponentDescriptor,
	DiscoveryCursor,
	type DiscoveryResult,
	type GraphSnapshot,
	type StudioSession,
	singleOutput,
} from "@analytics-studio/sdk";
import {
	type RefObject,
	useContext,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";
import { Calls } from "./calls";
import { ComponentBrowser, useAnchor } from "./component-browser";
import { useStudio } from "./studio";
import { nothingFocused } from "./window-focus";

/** A picker can offer one component for several outputs. */
const idOf = ({ key, producer }: ComponentDescriptor) =>
	JSON.stringify([key, producer?.nodeId]);
function choicesFor(result: DiscoveryResult) {
	if (result.kind === "components") return result.components;
	throw Error(
		result.kind === "unavailable"
			? result.message
			: "Workflow changed. Try again.",
	);
}
function contextFor(graph: GraphSnapshot, producer?: string) {
	return producer
		? { kind: "append" as const, producer: singleOutput(graph, producer) }
		: { kind: "source" as const };
}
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
	const calls = useContext(Calls);
	const { graph, capabilities, connection, pending, draft } =
		useStudio(session);
	const disconnected = connection !== "open";
	// Nothing answers while a write or a draft blocks edits. The menu waits as it is.
	const paused = !!pending || !!draft;
	const offer = producer ? capabilities.append : capabilities.createSource;
	const reason =
		connect || offer === true || !offer ? undefined : offer.unavailable;
	const hint = useId();
	const [loading, setLoading] = useState(false);
	const { revision } = graph;
	const openedAt = useRef(revision);
	const dialog = useRef<HTMLDialogElement>(null);
	// A native close event can arrive after the same dialog has reopened.
	const [opening, setOpening] = useState<number>();
	const open = opening !== undefined;
	const [choice, choose] = useState<ComponentDescriptor>();
	const [error, report] = useState("");
	const [editingCard, setEditingCard] = useState(false);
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
	const clearSearch = useEffectEvent(resetSearch);
	const [browsing, browse] = useState(false);
	const [updating, setUpdating] = useState(false);
	// The user could act on the picker before its components came.
	const waited = useRef(false);
	useEffect(() => {
		if (opening === undefined || editingCard || paused) return;
		const last = lastQuery.current;
		const preserve =
			last?.opening === opening &&
			last.producer === producer &&
			last.session === session &&
			last.graph.graphId === graph.graphId &&
			last.graph.revision === graph.revision;
		// An edit that was refused has changed nothing.
		if (preserve && last.graph === graph) return;
		let retry: ReturnType<typeof setTimeout> | undefined;
		const cursor = new DiscoveryCursor(session, () => session.read().graph);
		// Whether the browser has not drawn anything since the picker opened.
		let unseen = false;
		async function load() {
			let result: Awaited<ReturnType<typeof cursor.query>>;
			let failure: string | undefined;
			try {
				result = await cursor.query(contextFor(graph, producer));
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
			clearSearch();
			lastQuery.current = undefined;
			unseen = true;
		}
		report("");
		// Components that are here before the browser can deliver another key need no waiting.
		// Otherwise the user starts on Connect, and an Enter meant for it must reach it.
		const shown = preserve
			? undefined
			: setTimeout(() => {
					unseen = false;
					const button =
						dialog.current?.querySelector<HTMLElement>(".connect-input");
					if (!button || waited.current) return;
					waited.current = true;
					button.focus();
				});
		void load();
		return () => {
			active = false;
			clearTimeout(retry);
			clearTimeout(shown);
			cursor.cancel();
		};
	}, [session, graph, opening, producer, editingCard, paused]);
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
				const result = await cursor.query(contextFor(read(), producer), {
					text,
					offset,
					version,
					keys,
				});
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
		disconnected,
		paused,
		text,
		keys,
		request,
	]);
	const searchable = version !== undefined;
	const browser = browsing || searchable;
	useLayoutEffect(() => {
		if (
			!updating &&
			browser &&
			!choice &&
			dialog.current?.open &&
			nothingFocused()
		)
			dialog.current
				.querySelector<HTMLInputElement>("input[type=search]")
				?.focus();
	}, [updating, browser, choice]);
	const options = open ? [...menu, ...(page?.options ?? [])] : [];
	// Discovery can widen an already open dialog. Re-anchor before painting results.
	useAnchor(
		dialog,
		trigger,
		open && ((options.length || browser) && !editingCard ? "catalogue" : true),
	);
	const onlyConnections = !!connect && !options.length && !browser;
	const steps = graph.nodes;
	const receiver = steps.find((n) => n.id === producer);
	const output = receiver?.outputs[0];
	const receiverType = output?.typeName ?? output?.type.split(".").at(-1);
	useLayoutEffect(() => {
		const { activeElement } = document;
		// Late components leave the focus where the user has it.
		if (
			waited.current &&
			!choice &&
			dialog.current?.contains(activeElement) &&
			activeElement !== dialog.current
		)
			return;
		if (open && !loading && dialog.current?.open)
			dialog.current
				.querySelector<HTMLElement>(
					editingCard
						? "button"
						: choice
							? ".back"
							: onlyConnections
								? ".connect-input"
								: "input[type=search]",
				)
				?.focus();
	}, [open, choice, editingCard, onlyConnections, loading]);
	return (
		<>
			<button
				ref={trigger}
				aria-label={
					producer
						? "Add step from " + receiver?.name
						: steps.length
							? "Add source"
							: undefined
				}
				className={
					producer
						? "output-add"
						: steps.length
							? "disclosure disabled:opacity-50"
							: "rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
				}
				type="button"
				disabled={disconnected || disabled || !!reason}
				title={connect ? "Drag to an input or click to browse" : reason}
				onClick={() => {
					report("");
					setMenu([]);
					const editing = !!trigger.current
						?.closest(".canvas")
						?.querySelector(".step form:not(dialog form)");
					setEditingCard(editing);
					setLoading(!editing);
					waited.current = false;
					browse(false);
					setVersion(undefined);
					resetSearch();
					lastQuery.current = undefined;
					openedAt.current = revision;
					setOpening((previous) => (previous ?? 0) + 1);
					choose(undefined);
					dialog.current?.showModal();
				}}
			>
				{producer ? "+" : steps.length ? "+ Source" : "Add source"}
			</button>
			{reason && <span className="sr-only">{reason}</span>}
			<dialog
				ref={dialog}
				aria-label="Add step"
				onClose={(event) => {
					if (event.currentTarget.open) return;
					choose(undefined);
					setOpening(undefined);
				}}
				aria-describedby={editingCard ? hint : undefined}
				className="component-panel"
			>
				<h2 className="picker-heading mb-4 text-lg font-semibold">
					{choice?.label ??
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
				{editingCard ? (
					<p id={hint}>Press Enter or Escape in the open field first.</p>
				) : null}
				{open && !editingCard && (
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
						{loading && <p role="status">Loading components…</p>}
						{!loading && !error && !browser && !options.length && !connect && (
							<p role="alert">No compatible operations available.</p>
						)}
						{!onlyConnections && (options.length > 0 || browser) && (
							<ComponentBrowser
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
										inputs: op.arguments
											.map((a) =>
												a.type
													? `${a.label}: ${a.type}${a.defaultExpression ? ` = ${a.defaultExpression}` : ""}`
													: a.label,
											)
											.join(", "),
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
					onClick={() => dialog.current?.close()}
				>
					{open && !choice && !editingCard && (options.length > 0 || browser)
						? "×"
						: "Cancel"}
				</button>
			</dialog>
		</>
	);
}
