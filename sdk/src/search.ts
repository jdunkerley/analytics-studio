import type { ComponentInfo } from "./index";
export function normalizeSearch(text: string) {
	return text.toLowerCase().replaceAll("_", " ").trim();
}
function score(value: string, term: string, fuzzy: boolean) {
	const name = normalizeSearch(value);
	if (name === term) return 0;
	if (name.startsWith(term)) return 1;
	if (name.includes(term)) return 2;
	if (!fuzzy) return Infinity;
	let at = 0;
	for (const c of term) {
		at = name.indexOf(c, at) + 1;
		if (!at) return Infinity;
	}
	// Name matches occupy 0–2, aliases 3–5, fuzzy names 6, paths and groups 7–9.
	return 6;
}

export function componentRank(
	name: string,
	c: ComponentInfo | undefined,
	term: string,
) {
	return Math.min(
		score(name, term, true),
		...(c?.aliases ?? []).map(
			(alias) => score(alias, term, false) + (alias.includes(".") ? 7 : 3),
		),
		7 + score(c?.category ?? "Other", term, false),
		7 + score(c?.qualifiedName ?? "", term, false),
	);
}
