export const declarations = [
	'stations = sample("Bike trips")',
	"minimum = 200",
	'busy = stations.filter(column="Trips", at_least=minimum)',
	'total = sum(busy, column="Trips")',
];

// Only the numeric literal is editable in this first workflow.
// Never send user source or identifiers to the SQL engine.
export function parseBikeSource(source: string) {
	const lines = source.split("\n");
	let index = 0;
	let literal = "";
	for (const [i, line] of lines.entries()) {
		const code = line.split("#", 1)[0]?.trim();
		if (!code) continue;
		if (index === 1) {
			const match = /^minimum\s*=\s*(\d+)$/.exec(code);
			if (!match?.[1] || !Number.isSafeInteger(Number(match[1])))
				throw new Error(
					`Line ${i + 1} — Set minimum to a non-negative safe integer.`,
				);
			literal = match[1];
		} else if (code !== declarations[index]) {
			throw new Error(
				`Line ${i + 1} — Expected ${declarations[index] ?? "end of workflow"}.`,
			);
		}
		index++;
	}
	if (index !== declarations.length)
		throw new Error(`Line ${lines.length} — Missing ${declarations[index]}.`);
	return literal;
}
