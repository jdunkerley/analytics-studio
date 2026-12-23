import {
	DiscoveryCursor,
	type DiscoveryResult,
	type GraphDiscovery,
	type GraphEditor,
	type GraphSnapshot,
	type Operation,
	type WorkflowSession,
} from "@analytics-studio/sdk";
import {
	createContext,
	type RefObject,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Calls } from "./calls";
import { ComponentBrowser, useAnchor } from "./component-browser";
import { type CanvasEditor, pickerOptions, singleOutput } from "./graph-edit";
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
	useAnchor(dialog, trigger, open);
	const [choice, choose] = useState<Choice>();
	const [error, report] = useState("");
	const [editingCard, setEditingCard] = useState(false);
	const [menu, setMenu] = useState<readonly Choice[]>();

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
		  }
		| undefined
	>(undefined);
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
				lastQuery.current = {
					opening: opening as number,
					producer,
					graph: target.graph,
					discovery: target.discovery,
				};
				report("");
				if (next.length) browse(true);
				setMenu(next);
				choose(
					(previous) =>
						previous &&
						next.find(
							(o) =>
								o.id === previous.id &&
								(o.component?.unavailable ||
									(!target.writer && !previous.component?.unavailable)),
						),
				);
			} catch (reason) {
				if (active) {
					choose(undefined);
					setMenu([]);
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
			choose(undefined);
		}
		report("");
		void load(remote, producer);
		return () => {
			active = false;
			clearTimeout(retry);
			cursor.cancel();
		};
	}, [remote, opening, producer, editingCard]);
	useLayoutEffect(() => {
		if (
			!updating &&
			browsing &&
			!choice &&
			dialog.current?.open &&
			document.activeElement === document.body
		)
			dialog.current
				.querySelector<HTMLInputElement>("input[type=search]")
				?.focus();
	}, [updating, browsing, choice]);
	const options = open ? menu : native || remote ? [] : available();
	const onlyConnections = !!connect && !options?.length && !browsing;
	const steps = graph?.nodes ?? state?.snapshot.steps ?? [];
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
				<h2 className="mb-4 text-lg font-semibold">
					{choice?.label ??
						(onlyConnections
							? "Connect an output"
							: steps.length
								? "Add a step"
								: "Choose a source")}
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
						{!loading && !error && !options.length && !connect && (
							<p role="alert">No compatible operations available.</p>
						)}
						{!onlyConnections && (options.length > 0 || browsing) && (
							<ComponentBrowser
								entries={options.map((op) => {
									const parent = steps.find((s) => s.id === op.producer)?.name;
									return {
										id: op.id,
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
					className="disclosure mt-3"
					onClick={() => dialog.current?.close()}
				>
					Cancel
				</button>
			</dialog>
		</>
	);
}
