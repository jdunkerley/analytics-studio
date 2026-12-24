import { tablePreview } from "../../sdk/src/table.ts";
import { withTooling } from "./graph.mjs";
import {
	decodeCallWidgets,
	widgetProtocol,
	widgetRequest,
} from "./widgets.mjs";

const isTable = (type) => type === "Standard.Table.Table.Table";
function preprocessor(type) {
	const table = isTable(type);
	const module = table
		? "Standard.Visualization.Table.Visualization"
		: "Standard.Visualization.Preprocessor";
	return {
		visualizationModule: module,
		expression: {
			module,
			definedOnType: module,
			name: table ? "prepare_visualization" : "default_preprocessor",
		},
	};
}

export async function openResults(session) {
	const { Visualizations, DistributedProject } = await withTooling(
		async (app) => ({
			...(await import(`${app}ydoc-shared/dist/visualizations.js`)),
			...(await import(`${app}ydoc-shared/dist/yjsModel.js`)),
		}),
	);
	const project = new DistributedProject(session.indexDoc);
	const doc = project.visualizationsDoc;
	if (!doc) throw Error("Enso visualizations are unavailable.");
	// Enso can stop sending updates on a connection that still answers syncs.
	// Ask for missed previews regularly. An up-to-date reply is a few bytes.
	const provider = session.attach(doc, doc.guid, { resyncInterval: 1000 });
	const vis = new Visualizations(doc);
	let closed = false,
		destroyed = false;
	const active = new Set();
	let reading = false;
	let initialized = false;
	let reattachable = true;
	function disconnected() {
		if (initialized) invalidate();
	}
	function invalidate() {
		if (closed) return;
		closed = true;
		for (const pending of active)
			pending.reject(Error("Enso visualization session closed."));
		provider.off("connection-close", disconnected);
		unsubscribe();
	}
	function close() {
		invalidate();
		if (destroyed) return;
		provider.destroy();
		destroyed = true;
	}
	const unsubscribe = session.on("closed", invalidate);
	provider.on("connection-close", disconnected);
	async function visualize(
		nodes,
		signal,
		request,
		decode,
		{ previews = false, limit = Number.POSITIVE_INFINITY } = {},
	) {
		signal?.throwIfAborted();
		if (closed || project.visualizationsDoc !== doc)
			throw Error("Enso visualization session closed.");
		// A blank graph has no slots. Reserve initial reattachment for the first source.
		if (!nodes.length) return [];
		const pending = Promise.withResolvers();
		active.add(pending);
		const abort = () => pending.reject(signal.reason);
		signal?.addEventListener("abort", abort, { once: true });
		const ids = [];
		let retry;
		function check() {
			let ready = true;
			for (const id of ids) {
				const slot = vis.getSlot(id);
				if (!slot || slot.status === "failed")
					return pending.reject(
						Error(slot?.failure?.message ?? "Visualization unavailable."),
					);
				if (slot.status !== "ready") ready = false;
			}
			if (ready) pending.resolve();
		}
		const timer = setTimeout(() => {
			const phase = !ids.length
				? "sync"
				: ids.some((id) => vis.getSlot(id)?.status === "ready")
					? "partial"
					: "pending";
			pending.reject(
				Object.assign(Error("Enso visualization timed out."), {
					code: "visualization timeout: " + phase,
				}),
			);
		}, 30000);
		try {
			// Yjs reconnects during the initial handshake. No slots or results are
			// valid until the visualization subdocument has synchronized.
			if (!provider.synced) {
				const ready = Promise.withResolvers();
				const sync = (ok) => {
					if (ok) ready.resolve();
				};
				provider.on("sync", sync);
				try {
					await Promise.race([ready.promise, pending.promise]);
				} finally {
					provider.off("sync", sync);
				}
				signal?.throwIfAborted();
				if (closed || !provider.synced || project.visualizationsDoc !== doc)
					throw Error("Enso visualization session closed.");
			}
			function attachSlot(node) {
				return vis.createSlot({
					visualizationId: crypto.randomUUID(),
					contextId: session.contextId,
					nodeExternalId: node.id,
					request: request(node),
				});
			}
			// Only the first previews reattach. Every control query may, once,
			// within the shorter deadline its caller sets.
			const reattach = previews ? reattachable && 10000 : 5000;
			const kind = previews ? "initial previews" : "argument controls";
			if (previews) reattachable = false;
			// Until the first previews, a lost connection can still recover.
			if (previews) initialized = true;
			for (const node of nodes) ids.push(attachSlot(node));
			// The initial subdocument can synchronize without every slot receiving
			// a response. Reattach once with fresh IDs under the original deadline.
			if (reattach) {
				retry = setTimeout(() => {
					if (
						closed ||
						signal?.aborted ||
						!provider.synced ||
						project.visualizationsDoc !== doc ||
						!ids.some((id) => vis.getSlot(id)?.status === "pending")
					)
						return;
					try {
						console.warn(
							ids.some((id) => vis.getSlot(id)?.status === "ready")
								? "Studio reattaching partial " + kind
								: "Studio reattaching pending " + kind,
						);
						doc.transact(() => {
							// Keep ready responses and replace pending subscriptions in graph order.
							for (const [i, id] of ids.entries()) {
								if (vis.getSlot(id)?.status !== "pending") continue;
								vis.removeSlot(id);
								ids[i] = attachSlot(nodes[i]);
							}
						});
					} catch (error) {
						pending.reject(error);
					}
				}, reattach);
			}
			vis.slots.observeDeep(check);
			check();
			try {
				await pending.promise;
			} catch (error) {
				signal?.throwIfAborted();
				throw error;
			}
			signal?.throwIfAborted();
			if (closed || project.visualizationsDoc !== doc)
				throw Error("Enso visualization session closed.");
			return ids.map((id, i) => {
				const { response } = vis.getSlot(id);
				// Parsing and expanding block every other request on this server.
				if (response.length > limit)
					throw Object.assign(Error("Widget reply too large."), {
						tooLarge: true,
					});
				return decode(nodes[i], JSON.parse(new TextDecoder().decode(response)));
			});
		} finally {
			signal?.removeEventListener("abort", abort);
			active.delete(pending);
			clearTimeout(timer);
			clearTimeout(retry);
			vis.slots.unobserveDeep(check);
			doc.transact(() => {
				for (const id of ids) vis.removeSlot(id);
			});
		}
	}
	function read(graph, signal) {
		if (reading) return Promise.reject(Error("Enso result read in progress."));
		reading = true;
		const result = readPreviews(graph, signal);
		const finish = () => {
			reading = false;
		};
		result.then(finish, finish);
		return result;
	}
	function readPreviews(graph, signal) {
		return visualize(
			graph.nodes,
			signal,
			(node) => preprocessor(node.outputs[0].type),
			(node, value) => {
				const port = node.outputs[0];
				const preview = decodePreview(value, port.type);
				if (isTable(port.type) !== (preview.kind === "table"))
					throw Error("Unsupported Enso preview.");
				return { output: { nodeId: node.id, portId: port.id }, preview };
			},
			{ previews: true },
		);
	}
	const modern = widgetProtocol(session);
	async function widgets(id, descriptor, signal, options = {}) {
		const request = await widgetRequest(descriptor, {
			...options,
			modern: modern(),
		});
		const [raw] = await visualize(
			[{ id }],
			signal,
			() => request,
			(_, value) => value,
			{ limit: 8_000_000 },
		);
		return decodeCallWidgets(raw, descriptor, options.bindings, signal);
	}
	return {
		read,
		widgets,
		close,
		get closed() {
			return closed || project.visualizationsDoc !== doc;
		},
	};
}
const scalar = (value) => Number.isFinite(value) || typeof value === "string";
export function decodePreview(value, type) {
	if (
		type === "Standard.Base.System.File.File" &&
		value?.type === "File" &&
		value.constructor === "new" &&
		typeof value.path === "string"
	)
		return { kind: "scalar", value: value.path };
	if (scalar(value)) return { kind: "scalar", value };
	if (value?.type === "EnsoTableOrColumn" && Array.isArray(value.header)) {
		return decodePreview({
			kind: "grid",
			columns: value.header.map((name) => ({ name })),
			data: value.data,
			row_count: value.all_rows_count,
		});
	}
	const { columns, data, row_count: count } = value ?? {};
	if (
		value?.kind !== "grid" ||
		!Array.isArray(columns) ||
		!columns.length ||
		!columns.every((c) => typeof c?.name === "string") ||
		!Array.isArray(data) ||
		data.length !== columns.length ||
		!Number.isSafeInteger(count) ||
		count < 0 ||
		!data.every(
			(col) =>
				Array.isArray(col) &&
				col.length === count &&
				col.every((v) => v === null || scalar(v)),
		)
	)
		throw Error("Unsupported Enso preview.");
	return tablePreview(
		columns.map(({ name }, i) => ({ id: String(i), label: name })),
		Array.from({ length: count }, (_, i) => ({
			id: String(i),
			cells: data.map((col) => col[i]),
		})),
	);
}
