import LocalWorker from "./local.worker.js?worker";
export async function open() {
	const worker = new LocalWorker();
	const send = (data) =>
		new Promise((resolve, reject) => {
			worker.onmessage = (event) =>
				event.data.error
					? reject(Error(event.data.error))
					: resolve(event.data);
			worker.onerror = (event) => reject(Error(event.message));
			worker.postMessage(data);
		});
	return {
		evaluate: send,
		memory: () => send({ memory: true }),
		close: () => worker.terminate(),
	};
}
