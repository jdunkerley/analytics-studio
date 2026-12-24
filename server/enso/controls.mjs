import { discoverMethods } from "./discovery.mjs";

const conflict = { kind: "conflict" };
const unavailable = {
	kind: "unavailable",
	message: "Argument controls unavailable.",
};
const tooLarge = {
	kind: "unavailable",
	retryable: false,
	message: "This card has too many choices to list. Type values instead.",
};
export function controlQueries(session, view, current) {
	let batch = new AbortController();
	let tail = Promise.resolve();
	function cancel() {
		batch.abort();
		batch = new AbortController();
		return tail;
	}
	function read(query, caller) {
		// The search version also counts component groups, which controls ignore.
		const version = session.controlVersion;
		const signal = caller
			? AbortSignal.any([caller, batch.signal])
			: batch.signal;
		const deadline = AbortSignal.timeout(10000);
		const stale = () => signal.aborted || version !== session.controlVersion;
		const result = tail.then(async () => {
			if (stale()) return conflict;
			try {
				if (deadline.aborted) return unavailable;
				const answer = await resolve(
					query,
					AbortSignal.any([signal, deadline]),
				);
				return stale() || current()?.revision !== query.revision
					? conflict
					: answer;
			} catch (error) {
				if (stale()) return conflict;
				return error?.tooLarge ? tooLarge : unavailable;
			}
		});
		tail = result.then(() => {});
		const expired = Promise.withResolvers();
		const expire = () => expired.resolve(unavailable);
		deadline.addEventListener("abort", expire, { once: true });
		// The caller can time out before cleanup. Keep the queue chained to the actual operation.
		return Promise.race([result, expired.promise]).finally(() =>
			deadline.removeEventListener("abort", expire),
		);
	}
	async function resolve(query, signal) {
		const graph = current();
		if (
			!graph?.capabilities.editSource ||
			query.context.kind !== "append" ||
			query.search
		)
			return unavailable;
		if (session.controlVersion?.startsWith("loading:"))
			return { kind: "unavailable", message: "Suggestions are reloading." };
		const found = discoverMethods(session, graph, query);
		if (found.kind === "unavailable") return { ...found, retryable: false };
		if (found.kind !== "components") return found;
		const d = found.components.find((c) => c.key === query.controls.key);
		if (!d)
			return {
				kind: "unavailable",
				retryable: false,
				message: query.context.configureNodeId
					? "Component changed. Reopen the project to refresh the card."
					: "Component changed. Discard this draft and choose the component again.",
			};
		if (d.unavailable)
			return { kind: "unavailable", message: d.unavailable, retryable: false };
		if (d.arguments.some((a) => a.widget === "password")) return unavailable;
		const ids = Object.create(null);
		for (const { name, nodeId } of query.controls.feeds) {
			const node = graph.nodes.find((n) => n.id === nodeId);
			const arg = d.arguments.find((a) => a.label === name);
			if (!node || !arg?.feeds?.includes(node.name) || Object.hasOwn(ids, name))
				return unavailable;
			ids[name] = node.id;
		}
		const bindings = new Set(graph.nodes.map((n) => n.name));
		if (query.controls.draftName) bindings.add(query.controls.draftName);
		const controls = await view.widgets(
			query.context.producer.nodeId,
			d,
			signal,
			{ ids, bindings },
		);
		return { kind: "controls", arguments: controls };
	}
	return { read, cancel };
}
