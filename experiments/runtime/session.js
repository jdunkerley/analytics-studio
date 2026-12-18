// Both drivers process one edit at a time. Disposing a session cancels
// its caller even when the underlying worker drops the response.
export function cancellable(adapter) {
	let closed = false;
	let cancel;
	async function request(run) {
		if (closed) throw new Error("Session closed");
		if (cancel) throw new Error("Overlapping edits");
		const aborted = new Promise((_, reject) => {
			cancel = () => reject(new DOMException("Session closed", "AbortError"));
		});
		try {
			return await Promise.race([aborted, run()]);
		} finally {
			cancel = undefined;
		}
	}
	return {
		evaluate: (data) => request(() => adapter.evaluate(data)),
		memory: () => request(() => adapter.memory()),
		async close() {
			closed = true;
			cancel?.();
			await adapter.close();
		},
	};
}
