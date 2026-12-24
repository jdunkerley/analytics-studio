import {
	DiscoveryCursor,
	type DiscoveryResult,
	type GraphDiscovery,
	type GraphEditor,
	type GraphSnapshot,
	type Operation,
	singleOutput,
	type WorkflowSession,
} from "@analytics-studio/sdk";
import {
	createContext,
	type RefObject,
	useContext,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Calls } from "./calls";
import { ComponentBrowser, useAnchor } from "./component-browser";
import { type CanvasEditor, pickerOptions } from "./graph-edit";
export type RemotePicker = {
	discovery: GraphDiscovery;
	graph: GraphSnapshot;
	writer?: GraphEditor;
	changed?: () => void;
	history?: {
		historyPosition?: number;
		canUndo: boolean;
		canRedo: boolean;
		undo(): Promise<void>;
		redo(): Promise<void>;
	};
};
export const Disconnected = createContext(false);
export const AsyncComponents = createContext<RemotePicker | undefined>(
	undefined,
);

type Choice = Operation | Omit<Operation, "append">;
function choicesFor(
	result: DiscoveryResult,
	producer?: string,
): readonly Choice[] {
	if (result.kind !== "components")
		throw Error(
			result.kind === "unavailable"
				? result.message
				: "Workflow changed. Try again.",
		);
	return result.components.map((d) => ({
		...d,
		id: d.key,
		producer,
		component: d,
		validate: () => undefined,
	}));
}
export function AddStep({
	session,
	trigger,
	producer,
	connect,
	disabled,
}: {
	session: WorkflowSession | CanvasEditor | RemotePicker;

	producer?: string;
	connect?: () => void;
	trigger: RefObject<HTMLButtonElement | null>;
	disabled: boolean;
}) {
	const calls = useContext(Calls);
	const disconnected = useContext(Disconnected);
	const hint = useId();
	const native = "editor" in session ? session : undefined;
	const remote = "discovery" in session ? session : undefined;
	const graph = native?.editor.readGraph() ?? remote?.graph;
	const [loading, setLoading] = useState(false);
	const state = "read" in session ? session.read() : undefined;
	const revision = graph?.revision ?? state?.revision ?? 0;
	const openedAt = useRef(revision);
	const dialog = useRef<HTMLDialogElement>(null);
	// A native close event can arrive after the same dialog has reopened.
	const [opening, setOpening] = useState<number>();
	const open = opening !== undefined;
	const [choice, choose] = useState<Choice>();
	const [error, report] = useState("");
	const [editingCard, setEditingCard] = useState(false);
	const [menu, setMenu] = useState<readonly Choice[]>();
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
		options: readonly Choice[];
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
	function available(): readonly Choice[] | undefined {
		if ("editor" in session && graph) {
			const result = session.editor.discover({
				graphId: graph.graphId,
				revision: graph.revision,
				context: producer
					? { kind: "append", producer: singleOutput(graph, producer) }
					: { kind: "source" },
			});
			return choicesFor(result, producer);
		}
		return "operations" in session
			? session.operations?.filter(
					(op) => !producer || op.producer === producer,
				)
			: undefined;
	}
	const lastQuery = useRef<
		| {
				opening: number;
				producer?: string;
				graph: GraphSnapshot;
				discovery: GraphDiscovery;
				version?: number;
				menu: readonly Choice[];
		  }
		| undefined
	>(undefined);
	const clearSearch = useEffectEvent(resetSearch);
	const [browsing, browse] = useState(false);
	const [updating, setUpdating] = useState(false);
	useEffect(() => {
		if (opening === undefined || !remote || editingCard) return;
		const last = lastQuery.current;
		const preserve =
			last?.opening === opening &&
			last.producer === producer &&
			last.discovery === remote.discovery &&
			last.graph.graphId === remote.graph.graphId &&
			last.graph.revision === remote.graph.revision;
		let retry: ReturnType<typeof setTimeout> | undefined;
		const cursor = new DiscoveryCursor(remote.discovery, () => remote.graph);
		async function load(target: RemotePicker, id?: string) {
			try {
				const result = await cursor.query(
					id
						? {
								kind: "append",

								producer: singleOutput(target.graph, id),
							}
						: { kind: "source" },
				);
				if (!result || !active) return;
				if (result.kind === "unavailable" && result.retryable) {
					retry = setTimeout(() => {
						retry = undefined;
						if (active) void load(target, id);
					}, 1000);
					return;
				}
				const next = choicesFor(result, id);
				const nextVersion =
					result.kind === "components" ? result.version : undefined;
				const before = lastQuery.current;
				// Search results stay valid until the suggestions change.
				const sameSearch =
					nextVersion !== undefined && before?.version === nextVersion;
				lastQuery.current = {
					opening: opening as number,
					producer,
					graph: target.graph,
					discovery: target.discovery,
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
					const found = next.find((o) => o.id === previous.id);
					if (!found)
						return sameSearch && !before?.menu.some((o) => o.id === previous.id)
							? previous
							: undefined;
					return found.component?.unavailable ||
						(!target.writer && !previous.component?.unavailable)
						? found
						: undefined;
				});
			} catch (reason) {
				if (active) {
					choose(undefined);
					setMenu([]);
					setVersion(undefined);
					// The next successful refresh repeats the search from its start.
					requestPage({ offset: 0 });
					setExtra(undefined);
				}
				if (active)
					report(
						reason instanceof Error
							? reason.message
							: "Components unavailable.",
					);
			} finally {
				if (active && !retry) {
					setLoading(false);
					setUpdating(false);
				}
			}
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
		}
		report("");
		void load(remote, producer);
		return () => {
			active = false;
			clearTimeout(retry);
			cursor.cancel();
		};
	}, [remote, opening, producer, editingCard]);
	// Refreshed controls replace the session without invalidating a search.
	const currentRemote = useEffectEvent(() => remote);
	useEffect(() => {
		const { offset } = request;
		if (
			opening === undefined ||
			(!text && !keys?.length) ||
			version === undefined ||
			disconnected
		)
			return;
		const searched = version;
		let cursor: DiscoveryCursor | undefined;
		let active = true;
		async function load() {
			const target = currentRemote();
			if (!target) return;
			cursor = new DiscoveryCursor(target.discovery, () => target.graph);
			try {
				const result = await cursor.query(
					producer
						? {
								kind: "append",
								producer: singleOutput(target.graph, producer),
							}
						: { kind: "source" },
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
				const found = choicesFor(result, producer);
				setExtra((previous) => ({
					version: searched,
					text,
					options: [...(offset ? (previous?.options ?? []) : []), ...found],
					next: result.kind === "components" ? result.next : undefined,
					firstAdded: offset ? found[0]?.id : undefined,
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
	}, [opening, version, producer, disconnected, text, keys, request]);
	const searchable = version !== undefined;
	const browser = browsing || searchable;
	useLayoutEffect(() => {
		if (
			!updating &&
			browser &&
			!choice &&
			dialog.current?.open &&
			document.activeElement === document.body
		)
			dialog.current
				.querySelector<HTMLInputElement>("input[type=search]")
				?.focus();
	}, [updating, browser, choice]);
	const options = open
		? menu && [...menu, ...(page?.options ?? [])]
		: native || remote
			? []
			: available();
	// Discovery can widen an already open dialog. Re-anchor before painting results.
	useAnchor(
		dialog,
		trigger,
		open && ((options?.length || browser) && !editingCard ? "catalogue" : true),
	);
	const onlyConnections = !!connect && !options?.length && !browser;
	const steps = graph?.nodes ?? state?.snapshot.steps ?? [];
	const receiverType = graph?.nodes
		.find((n) => n.id === producer)
		?.outputs[0]?.type?.split(".")
		.at(-1);
	useLayoutEffect(() => {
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
	if (!options || (!open && producer && !options.length && !connect && !remote))
		return null;
	return (
		<>
			<button
				ref={trigger}
				aria-label={
					producer
						? "Add step from " +
							steps.find((step) => step.id === producer)?.name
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
				disabled={
					disconnected ||
					disabled ||
					(!native && !remote && !options.length && !connect)
				}
				title={
					connect
						? "Drag to an input or click to browse"
						: !native && !remote && !options.length
							? "No more compatible operations"
							: undefined
				}
				onClick={() => {
					report("");
					try {
						setMenu(
							"discovery" in session
								? []
								: "editor" in session
									? available()
									: pickerOptions(
											session,
											options.filter((o): o is Operation => "append" in o),
										),
						);
					} catch (reason) {
						setMenu([]);
						report(
							reason instanceof Error
								? reason.message
								: "Operations unavailable.",
						);
					}
					setEditingCard(
						!!trigger.current
							?.closest(".canvas")
							?.querySelector(".step form:not(dialog form)"),
					);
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
			{!native && !remote && !options.length && !connect && (
				<span className="sr-only">No more compatible operations</span>
			)}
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
									Add a step <span>from</span>{" "}
									<b>{steps.find((s) => s.id === producer)?.name}</b>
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
								Connect {steps.find((s) => s.id === producer)?.name} to an
								input…
							</button>
						)}
						{!choice && error && <p role="alert">{error}</p>}
						{loading && <p role="status">Loading components…</p>}
						{!loading && !error && !browser && !options.length && !connect && (
							<p role="alert">No compatible operations available.</p>
						)}
						{!onlyConnections && (options.length > 0 || browser) && (
							<ComponentBrowser
								failed={!!error && !searchable && !menu?.length}
								initialCount={menu?.length}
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
									const parent = steps.find((s) => s.id === op.producer)?.name;
									return {
										id: op.id,
										name:
											producer || !parent
												? op.label
												: op.label + " · from " + parent,
										label: op.label + (parent ? " · from " + parent : ""),
										component: op.component,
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
											if (
												calls &&
												!op.component?.unavailable &&
												(!remote || remote.writer)
											) {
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
						<p role="alert">
							{choice.component?.unavailable ?? "This project is read-only."}
						</p>
						{choice.component && (
							<p>
								{choice.component.qualifiedName} → {choice.component.result}
							</p>
						)}
						{choice.component?.receiverType && (
							<p>On {choice.component.receiverType}</p>
						)}
						{choice.arguments.map((a) => (
							<p key={a.label}>
								{a.label} · {a.type}{" "}
								{a.choices.length > 0 && <span>{a.choices.join(", ")}</span>}{" "}
								{a.defaultExpression && (
									<span>Default · {a.defaultExpression}</span>
								)}
							</p>
						))}
						{choice.component?.documentation && (
							<>
								<h3>Documentation</h3>
								<p className="whitespace-pre-wrap">
									{choice.component.documentation}
								</p>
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
