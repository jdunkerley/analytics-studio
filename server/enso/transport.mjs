import { ensoRequestLimit } from "../../src/enso-transport.ts";
import { inputLimit } from "../../src/import-table.ts";

// Engine messages can contain source or values. Log only known failure categories.
export function failureStage(error) {
	if (error.message === "Enso visualization timed out.")
		return "visualization timeout";
	if (error.message === "Incomplete initial suggestion stream.")
		return "initial suggestions";
	if (error.message?.startsWith?.("Enso request timed out: "))
		return "engine request timeout";
	return "";
}
function validControls({ controls, context, search }) {
	return (
		search === undefined &&
		context?.kind === "append" &&
		typeof controls?.key === "string" &&
		(controls.draftName === undefined ||
			(context.configureNodeId === undefined &&
				typeof controls.draftName === "string")) &&
		Object.keys(controls).every(
			(k) => k === "key" || k === "feeds" || k === "draftName",
		) &&
		Array.isArray(controls.feeds) &&
		controls.feeds.every(
			(f) =>
				typeof f?.name === "string" &&
				typeof f.nodeId === "string" &&
				Object.keys(f).length === 2,
		)
	);
}

// Local, opt-in, single owner. The trusted server provisions the fixture.
export function projectRoutes(
	open,
	readSaved = async () => undefined,
	allowBlank = false,
) {
	let owner, opening, timer, closing, controller, pendingCleanup;
	let stopped = false;
	let cleaning, retryTimer;
	function scheduleRetry() {
		if (!pendingCleanup || stopped || retryTimer) return;
		// Retry once even when the tab has gone away. A concurrent open or
		// shutdown shares the same cleanup promise and cannot skip it.
		retryTimer = setTimeout(() => {
			// Keep the spent timer until cleanup succeeds. A joined open may
			// fail with this same cleanup and must not schedule another retry.
			finishCleanup().catch((error) =>
				console.error(
					"Studio background cleanup failed",
					error.code ?? error.name,
				),
			);
		}, 10000);
		retryTimer.unref();
	}
	function finishCleanup() {
		if (!pendingCleanup) return Promise.resolve();
		cleaning ??= Promise.resolve()
			.then(pendingCleanup)
			.then(() => {
				pendingCleanup = undefined;
				clearTimeout(retryTimer);
				retryTimer = undefined;
			})
			.finally(() => {
				cleaning = undefined;
			});
		return cleaning;
	}
	// A pagehide keepalive can overtake an earlier open on another socket.
	let ownerKey;
	const cancelled = new Set();
	function close() {
		clearTimeout(timer);
		if (!opening) return finishCleanup();
		controller.abort();
		closing ??= opening
			.then(
				(project) => {
					pendingCleanup = () => project.close();
					return finishCleanup();
				},
				(error) => {
					// A failed retry can carry a narrower fixture-only callback.
					if (typeof error?.retryCleanup === "function")
						pendingCleanup ??= error.retryCleanup;
					if (
						error !== controller.signal.reason &&
						error?.name !== "AbortError"
					)
						throw error;
				},
			)
			.finally(() => {
				owner = undefined;
				opening = undefined;
				closing = undefined;
				scheduleRetry();
			});
		return closing;
	}
	async function handle(req, res) {
		function send(status, data = {}) {
			res.writeHead(status, {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			});
			res.end(JSON.stringify(data));
		}
		const host = `127.0.0.1:${req.socket.localPort}`;
		const upload =
			req.url === "/commit" &&
			req.headers["content-type"] === "application/octet-stream";
		const token = req.headers["x-studio-session"];
		const key = req.headers["x-studio-project"] ?? token;
		if (
			typeof key !== "string" ||
			!/^[a-f0-9-]{36}$/.test(key) ||
			req.socket.remoteAddress !== "127.0.0.1" ||
			req.headers.host !== host ||
			req.headers.origin !== `http://${host}` ||
			req.method !== "POST" ||
			(!upload && req.headers["content-type"] !== "application/json") ||
			typeof token !== "string" ||
			!/^[a-f0-9-]{36}$/.test(token)
		)
			return send(403);
		if (
			![
				"/open",
				"/close",
				"/read",
				"/source",
				"/status",
				"/discover",
				"/commit",
				"/undo",
				"/redo",
			].includes(req.url)
		)
			return send(404);
		let data, file;
		if (upload && (owner !== token || ownerKey !== key)) return send(409);
		let size = 0;
		const chunks = [];
		try {
			for await (const chunk of req) {
				size += chunk.length;
				if (size > ensoRequestLimit + (upload ? 1 + inputLimit : 0))
					return send(413);
				chunks.push(chunk);
			}
			const body = Buffer.concat(chunks);
			if (upload) {
				const split = body.indexOf(10);
				if (split < 0) return send(400);
				if (split > ensoRequestLimit || body.length - split - 1 > inputLimit)
					return send(413);
				const header = JSON.parse(body.toString("utf8", 0, split));
				if (
					!Number.isSafeInteger(header.index) ||
					header.index < 0 ||
					typeof header.name !== "string" ||
					Object.keys(header).length !== 3
				)
					return send(400);
				data = header.edit;
				file = {
					name: header.name,
					index: header.index,
					bytes: body.subarray(split + 1),
				};
			} else data = JSON.parse(body.toString());
			if (
				data === null ||
				typeof data !== "object" ||
				Array.isArray(data) ||
				(req.url === "/discover"
					? Object.keys(data).some(
							(key) =>
								![
									"graphId",
									"revision",
									"context",
									"search",
									"controls",
								].includes(key),
						) ||
						("controls" in data && !validControls(data)) ||
						!["append", "source", "targets"].includes(data.context?.kind) ||
						("search" in data &&
							(typeof data.search?.text !== "string" ||
								Object.keys(data.search).some(
									(k) =>
										!["text", "offset", "limit", "version", "keys"].includes(k),
								)))
					: req.url === "/status"
						? Object.keys(data).some((k) => k !== "revision") ||
							("revision" in data && !Number.isSafeInteger(data.revision))
						: req.url === "/undo" || req.url === "/redo"
							? Object.keys(data).some(
									(k) => !["graphId", "baseRevision"].includes(k),
								)
							: req.url === "/commit"
								? Object.keys(data).some(
										(key) =>
											!["graphId", "baseRevision", "commands"].includes(key),
									) || !Array.isArray(data.commands)
								: allowBlank && req.url === "/open" && data.blank === true
									? Object.keys(data).length !== 1
									: Object.keys(data).length)
			)
				return send(400);
		} catch {
			return send(400);
		}
		if (stopped) return send(503);
		if (req.url === "/source") {
			// The private project key identifies its saved Code. Reading it never
			// starts or closes a session, so it works after a failed open.
			try {
				return send(200, { source: await readSaved(key) });
			} catch (error) {
				console.error("Studio saved Code failed", error.name);
				return send(503);
			}
		}
		if (req.url === "/close") {
			cancelled.add(token);
			if (cancelled.size > 1024)
				cancelled.delete(cancelled.values().next().value);
		} else if (cancelled.has(token)) return send(409);
		if (owner !== undefined && token !== owner) return send(409);
		try {
			if (req.url === "/close") {
				await close();
				return send(200);
			}
			if (closing) return send(409);
			if (!opening) {
				if (req.url !== "/open") return send(409);
				owner = token;
				ownerKey = key;
				controller = new AbortController();
				const { signal } = controller;
				opening = finishCleanup().then(() => {
					signal.throwIfAborted();
					return open(signal, key, data.blank === true);
				});
			}
			if (req.url !== "/status") {
				clearTimeout(timer);
				timer = setTimeout(
					() =>
						close().catch((error) =>
							console.error(
								"Studio idle cleanup failed",
								error.code ?? error.name,
							),
						),
					15 * 60 * 1000,
				);
				timer.unref();
			}
			const active = opening;
			const project = await active;
			if (closing || active !== opening) return send(409);
			if (project.disconnected) {
				await close();
				return send(409);
			}
			if (req.url === "/status")
				return send(200, {
					...project.status?.(data),
					controlVersion: project.controlVersion,
				});
			if (req.url === "/discover" && data.controls) {
				if (res.destroyed) return;
				const controller = new AbortController();
				const cancel = () => controller.abort();
				res.once("close", cancel);
				try {
					const answer = await project.discover(data, controller.signal);
					if (active === opening && project.disconnected) await close();
					if (res.destroyed) return;
					if (closing || active !== opening) return send(409);
					send(200, answer);
				} finally {
					res.off("close", cancel);
				}
				return;
			}
			const snapshot =
				req.url === "/discover"
					? await project.discover(data)
					: req.url === "/commit"
						? await project.commit(data, file)
						: req.url === "/undo" || req.url === "/redo"
							? await project.history(req.url.slice(1), data)
							: await project.read();
			if (closing || active !== opening) return send(409);
			if (project.disconnected) {
				await close();
				return send(409);
			}
			return send(200, snapshot);
		} catch (error) {
			if (req.url !== "/close" && cancelled.has(token)) return send(409);
			if (
				error.code === "ENSO_EDIT_REVERTED" &&
				["/commit", "/undo", "/redo"].includes(req.url)
			)
				return send(200, {
					status: "rejected",
					message: error.previewFailed
						? "Enso ran this change but could not preview the result. The previous source was restored and may have run again. External effects may remain."
						: "Enso could not evaluate this change. The previous source was restored and may have run again. External effects may remain.",
				});
			console.error(
				"Studio project request failed",
				error.name,
				error.code ?? failureStage(error),
			);
			if (owner === token) await close().catch(() => {});
			return send(503);
		}
	}
	return Object.assign(handle, {
		close() {
			stopped = true;
			clearTimeout(retryTimer);
			return close();
		},
	});
}
