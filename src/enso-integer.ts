export function ensoInteger(value: unknown): number | undefined {
	if (typeof value === "string" && /^-?(0|[1-9][0-9]*)$/.test(value))
		value = Number(value);
	return typeof value === "number" && Number.isSafeInteger(value)
		? value
		: undefined;
}
