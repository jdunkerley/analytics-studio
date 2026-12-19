import { Handle, Position, ReactFlow } from "@xyflow/react";
import {
	createContext,
	useContext,
	useLayoutEffect,
	useMemo,
	useState,
} from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./graph.css";

const flow = location.search === "?flow";
const inputs = [
	{
		id: "table",
		source: "stations",
		target: "busy",
		label: "Table",
		left: "25%",
	},
	{
		id: "threshold",
		source: "minimum",
		target: "busy",
		label: "Threshold",
		left: "75%",
	},
	{
		id: "sum",
		source: "busy",
		target: "total",
		label: "Filtered rows",
		left: "50%",
	},
	{
		id: "also",
		source: "stations",
		target: "other",
		label: "All rows",
		left: "50%",
	},
];
const labels = {
	stations: "Stations",
	minimum: "Minimum",
	busy: "Filter",
	total: "Filtered total",
	other: "Original total",
};
const previews = {
	stations: "4 stations",
	minimum: "200",
	busy: "Riverside · Market Street",
	total: "596",
	other: "855",
};

function port(id, type, left) {
	const props = { "data-port": id, style: { left }, className: `port ${type}` };
	return flow ? (
		<Handle
			key={id}
			{...props}
			id={id}
			type={type}
			position={type === "target" ? Position.Top : Position.Bottom}
			isConnectable={false}
		/>
	) : (
		<span key={id} {...props} />
	);
}
const View = createContext(null);
function Card({ id }) {
	const data = useContext(View);
	const { edges, folded, preview, toggleFold, togglePreview, width } = data;
	const incoming = edges.filter((e) => e.target === id);
	return (
		<article id={id} tabIndex={-1} aria-label={labels[id]} style={{ width }}>
			{incoming.map((e) => port(e.id, "target", e.left))}
			<strong>{labels[id]}</strong>
			<div className="inputs">
				{incoming.map((e) => (
					<button
						key={e.id}
						type="button"
						onClick={() => document.getElementById(e.source).focus()}
					>
						{e.label} from {labels[e.source]}
					</button>
				))}
			</div>
			{id === "busy" && (
				<>
					<button type="button" onClick={toggleFold}>
						{folded ? "Expand" : "Fold"} expression
					</button>
					<button type="button" onClick={togglePreview}>
						{preview ? "Hide" : "Show"} result
					</button>
					{!folded && (
						<code>stations.filter(column="Trips", at_least=minimum)</code>
					)}
				</>
			)}
			{(id !== "busy" || preview) && <p>{previews[id]}</p>}
			{edges.some((e) => e.source === id) && port(`${id}-out`, "source", "50%")}
		</article>
	);
}

const nodeTypes = { card: Card };
function HtmlGraph({ nodes, edges }) {
	const [paths, setPaths] = useState([]);
	useLayoutEffect(() => {
		// Recompute when card layout or connectivity changes.
		if (!nodes.length) return;
		const bounds = document.querySelector("main").getBoundingClientRect();
		function point(id) {
			const r = document
				.querySelector(`[data-port="${id}"]`)
				.getBoundingClientRect();
			return [
				r.left + r.width / 2 - bounds.left,
				(id.endsWith("-out") ? r.bottom : r.top) - bounds.top,
			];
		}
		setPaths(
			edges.map((e) => {
				const [x, y] = point(`${e.source}-out`);
				const [u, v] = point(e.id);
				const mid = (v + y) / 2;
				return (
					<path
						key={e.id}
						data-wire={e.id}
						d={`M${x},${y} C${x},${mid} ${u},${mid} ${u},${v}`}
					/>
				);
			}),
		);
	}, [edges, nodes]);
	return (
		<>
			<svg aria-hidden="true" width="100%" height="100%">
				{paths}
			</svg>
			{nodes.map(({ id, position }) => (
				<div
					key={id}
					style={{ position: "absolute", left: position.x, top: position.y }}
				>
					<Card id={id} />
				</div>
			))}
		</>
	);
}

function App() {
	const [folded, setFolded] = useState(false);
	const [preview, setPreview] = useState(true);
	const [fork, setFork] = useState(false);
	const [viewport, setViewport] = useState(innerWidth);
	useLayoutEffect(() => {
		const resize = () => setViewport(innerWidth);
		window.addEventListener("resize", resize);
		return () => window.removeEventListener("resize", resize);
	}, []);
	const width = Math.min(540, Math.floor((viewport - 100) / 2));
	const edges = inputs.slice(0, fork ? 4 : 3);
	const data = {
		edges,
		folded,
		preview,
		width,
		toggleFold: () => setFolded(!folded),
		togglePreview: () => setPreview(!preview),
	};
	// Preserve React Flow measurements across fold and preview changes.
	const nodes = useMemo(
		() =>
			Object.keys(labels)
				.filter((id) => fork || id !== "other")
				.map((id) => ({
					id,
					type: "card",
					position: {
						x: ["minimum", "other"].includes(id) ? width + 65 : 25,
						y: { stations: 20, minimum: 20, busy: 185, other: 185, total: 560 }[
							id
						],
					},
					data: {},
				})),
		[width, fork],
	);
	return (
		<>
			<header>
				<h1>{flow ? "React Flow" : "HTML and SVG"}</h1>
				<button type="button" onClick={() => setFork(!fork)}>
					{fork ? "Remove" : "Add"} second consumer
				</button>
			</header>
			<View.Provider value={data}>
				<main>
					{flow ? (
						<ReactFlow
							nodes={nodes}
							edges={edges.map(({ id, source, target }) => ({
								id,
								source,
								target,
								sourceHandle: `${source}-out`,
								targetHandle: id,
							}))}
							nodeTypes={nodeTypes}
							nodesDraggable={false}
							nodesConnectable={false}
							elementsSelectable={false}
							nodesFocusable={false}
							edgesFocusable={false}
							zoomOnScroll={false}
							zoomOnDoubleClick={false}
							zoomOnPinch={false}
							panOnDrag={false}
						/>
					) : (
						<HtmlGraph nodes={nodes} edges={edges} />
					)}
				</main>
			</View.Provider>
		</>
	);
}
createRoot(document.getElementById("root")).render(<App />);
