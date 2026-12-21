// Local, opt-in, single owner. The trusted server provisions the fixture.
export function projectRoutes(open) {
	let owner, opening, timer, closing, controller;
	// A pagehide keepalive can overtake an earlier open on another socket.
	const cancelled = new Set();
	function close() {
		clearTimeout(timer);
		if (!opening) return Promise.resolve();
		controller.abort();
		closing ??= opening
			.then(
				(project) => project.close(),
				(error) => {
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
		const token = req.headers["x-studio-session"];
		if (
			req.socket.remoteAddress !== "127.0.0.1" ||
			req.headers.host !== host ||
			req.headers.origin !== `http://${host}` ||
			req.method !== "POST" ||
			req.headers["content-type"] !== "application/json" ||
			typeof token !== "string" ||
			!/^[a-f0-9-]{36}$/.test(token)
		)
			return send(403);
		if (!["/open", "/close", "/read"].includes(req.url)) return send(404);
		let size = 0;
		const chunks = [];
		try {
			for await (const chunk of req) {
				size += chunk.length;
				if (size > 65536) return send(413);
				chunks.push(chunk);
			}
			const data = JSON.parse(Buffer.concat(chunks).toString());
			if (
				data === null ||
				typeof data !== "object" ||
				Array.isArray(data) ||
				Object.keys(data).length
			)
				return send(400);
		} catch {
			return send(400);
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
				controller = new AbortController();
				opening = Promise.resolve().then(() => open(controller.signal));
			}
			clearTimeout(timer);
			timer = setTimeout(() => close().catch(() => {}), 15 * 60 * 1000);
			timer.unref();
			const active = opening;
			const project = await active;
			if (closing || active !== opening) return send(409);
			const snapshot = await project.read();
			if (closing || active !== opening) return send(409);
			return send(200, snapshot);
		} catch (error) {
			if (req.url !== "/close" && cancelled.has(token)) return send(409);
			console.error(
				"Studio project request failed",
				error.name,
				error.code ?? "",
			);
			if (owner === token) await close().catch(() => {});
			return send(503);
		}
	}
	return Object.assign(handle, { close });
}
