export function notifySubscribers(
	listeners: ReadonlySet<() => void>,
	onSubscriberError?: (error: unknown) => void,
) {
	for (const listener of listeners) {
		try {
			listener();
		} catch (error) {
			// Observers cannot veto a state transition or starve later observers.
			try {
				onSubscriberError?.(error);
			} catch {
				/* Reporting is best effort. */
			}
		}
	}
}
