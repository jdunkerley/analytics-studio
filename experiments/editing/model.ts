import { evaluateBikeTrips } from "@analytics-studio/sdk/example";

export const fixture = [
	"# bike trips",
	evaluateBikeTrips(200).source.replace(
		"minimum = 200",
		"# keep this spacing\nminimum  =  200  # inclusive\n# consumers",
	),
	"",
].join("\n");
export type Mode = "source" | "structure";
type Id = "stations" | "minimum" | "busy" | "total";
type Line =
	| string
	| {
			id: Id;
			prefix: string;
			name: string;
			equals: string;
			value: string;
			suffix: string;
	  };
type Document = string | Line[];
const filter = (name: string) =>
	`stations.filter(column="Trips", at_least=${name})`;

export class Diagnostic extends Error {
	constructor(
		readonly line: number,
		message: string,
	) {
		super(message);
	}
}

// Only the number may be renamed. The four distinct operations identify the steps.
function parse(source: string): Line[] {
	const names = new Set<string>();
	let threshold = "";
	const seen = new Set<Id>();
	const lines = source.split("\n").map((text, index): Line => {
		if (/^\s*(#|$)/.test(text)) return text;
		const match = /^(\s*)([a-zA-Z_]\w*)(\s*=\s*)([^#]*?)(\s*(?:#.*)?)$/.exec(
			text,
		);
		const fail = new Diagnostic(
			index + 1,
			"Expected a unique, complete bike trips declaration with earlier inputs",
		);
		if (!match) throw fail;
		const [, prefix = "", name = "", equals = "", value = "", suffix = ""] =
			match;
		if (names.has(name)) throw fail;
		names.add(name);
		let id: Id;
		if (name === "stations" && value === 'sample("Bike trips")')
			id = "stations";
		else if (
			name === "busy" &&
			threshold &&
			seen.has("stations") &&
			value === filter(threshold)
		)
			id = "busy";
		else if (
			name === "total" &&
			seen.has("busy") &&
			value === 'sum(busy, column="Trips")'
		)
			id = "total";
		else if (
			!["stations", "busy", "total"].includes(name) &&
			/^\d+$/.test(value) &&
			Number.isSafeInteger(Number(value))
		) {
			id = "minimum";
			threshold = name;
		} else throw fail;
		if (seen.has(id)) throw fail;
		seen.add(id);
		return { id, prefix, name, equals, value, suffix };
	});
	if (seen.size !== 4)
		throw new Diagnostic(lines.length, "Expected all four steps");
	return lines;
}
function print(line: Line) {
	return typeof line === "string"
		? line
		: line.prefix + line.name + line.equals + line.value + line.suffix;
}
function render(doc: Document) {
	return typeof doc === "string" ? doc : doc.map(print).join("\n");
}
function project(doc: Document) {
	return typeof doc === "string" ? parse(doc) : doc;
}

export class Session {
	private past: Document[] = [];
	private future: Document[] = [];
	private doc: Document;
	readonly folded = new Set<Id>();
	constructor(
		readonly mode: Mode,
		source = fixture,
	) {
		const lines = parse(source);
		this.doc = mode === "source" ? source : lines;
	}
	get source() {
		return render(this.doc);
	}
	get steps() {
		return project(this.doc).filter((line) => typeof line !== "string");
	}
	get total() {
		const minimum = this.steps.find((step) => step.id === "minimum");
		return evaluateBikeTrips(Number(minimum?.value)).steps[3]?.result;
	}
	private commit(doc: Document) {
		if (render(doc) === this.source) return;
		this.past.push(this.doc);
		this.doc = doc;
		this.future = [];
	}
	apply(source: string) {
		const lines = parse(source);
		this.commit(this.mode === "source" ? source : lines);
	}
	edit(value: number, name?: string) {
		if (!Number.isSafeInteger(value) || value < 0)
			throw new RangeError("Expected a non-negative safe integer");
		if (name !== undefined && !/^[a-zA-Z_]\w*$/.test(name))
			throw new Error("Invalid name");
		const doc = this.doc;
		const previous = this.steps.find((step) => step.id === "minimum")?.value;
		const literal =
			previous && Number(previous) === value ? previous : String(value);
		if (typeof doc === "string") {
			// Apply source ranges from right to left so earlier offsets stay valid.
			let offset = 0;
			const edits: { start: number; end: number; text: string }[] = [];
			for (const line of parse(doc)) {
				if (typeof line !== "string") {
					const start = offset + line.prefix.length;
					const rhs = start + line.name.length + line.equals.length;
					if (line.id === "minimum") {
						if (name)
							edits.push({ start, end: start + line.name.length, text: name });
						edits.push({
							start: rhs,
							end: rhs + line.value.length,
							text: literal,
						});
					}
					if (name && line.id === "busy")
						edits.push({
							start: rhs,
							end: rhs + line.value.length,
							text: filter(name),
						});
				}
				offset += print(line).length + 1;
			}
			let next = doc;
			for (const { start, end, text } of edits.reverse())
				next = next.slice(0, start) + text + next.slice(end);
			this.apply(next);
		} else {
			const next = doc.map((line) => {
				if (typeof line === "string") return line;
				if (line.id === "minimum")
					return { ...line, name: name ?? line.name, value: literal };
				if (line.id === "busy" && name) return { ...line, value: filter(name) };
				return line;
			});
			parse(render(next));
			this.commit(next);
		}
	}
	undo() {
		const prev = this.past.pop();
		if (prev !== undefined) {
			this.future.push(this.doc);
			this.doc = prev;
		}
	}
	redo() {
		const next = this.future.pop();
		if (next !== undefined) {
			this.past.push(this.doc);
			this.doc = next;
		}
	}
	// Move the two independent declarations with their leading comments.
	swapInputs() {
		const lines =
			typeof this.doc === "string" ? this.doc.split("\n") : this.doc;
		const parsed = project(this.doc);
		const boundaries = parsed.flatMap((line, i) =>
			typeof line === "string" ? [] : [i + 1],
		);
		const [first, second] = boundaries;
		if (!first || !second) throw new Error("Missing inputs");
		const moved = [
			...lines.slice(first, second),
			...lines.slice(0, first),
			...lines.slice(second),
		];
		if (typeof this.doc === "string") this.apply(moved.join("\n"));
		else this.commit(moved);
	}
	save() {
		return JSON.stringify(this.doc);
	}
	static reopen(mode: Mode, saved: string) {
		const stored: Document = JSON.parse(saved);
		if (mode === "source" && typeof stored === "string")
			return new Session(mode, stored);
		if (mode !== "structure" || !Array.isArray(stored))
			throw new Error("Wrong representation");
		const session = new Session(mode, render(stored));
		// Only snapshots produced by save() are supported. Reject mismatched role IDs.
		if (session.save() !== saved)
			throw new Error("Inconsistent stored declarations");
		session.doc = stored;
		return session;
	}
}
