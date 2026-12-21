import { booleanArgument } from "../../sdk/src/graph.ts";
import { isPasswordArgument } from "../../src/enso-wires.ts";

const widgets = new Map(
	[
		["Numbers.Integer", "integer"],
		["Numbers.Float", "float"],
		["Boolean.Boolean", "boolean"],
		["Time.Date.Date", "date"],
		["Time.Time_Of_Day.Time_Of_Day", "time"],
		["Time.Date_Time.Date_Time", "datetime"],
		["Text.Text", "string"],
	].map(([name, kind]) => ["Standard.Base.Data." + name, kind]),
);
export function widgetFor(a) {
	if (isPasswordArgument(a.label)) return "password";
	if (widgets.get(a.type) === "boolean") return "boolean";
	return a.choices.length ? undefined : widgets.get(a.type);
}
const constructors = {
	date: "Date",
	time: "Time_Of_Day",
	datetime: "Date_Time",
};
const numeric = {
	integer: /^-?\d+$/,
	float: /^-?\d+(?:\.\d+)?$/,
};
export function validateLiteral(a, value) {
	if (a.feeds?.includes(value)) return;
	if (numeric[a.widget] && !numeric[a.widget].test(value))
		throw Error("Expected " + a.widget + " for " + a.label + ".");
	if (a.widget === "boolean" && !Object.values(booleanArgument).includes(value))
		throw Error("Expected a boolean.");
}
export function literalCode(a, value) {
	validateLiteral(a, value);
	if (a.widget === "password") throw Error("Secure binding unavailable.");
	if (a.feeds?.includes(value)) return value;
	if (a.widget === "boolean" && Object.values(booleanArgument).includes(value))
		return value === booleanArgument.true ? "True" : "False";
	const ctor = constructors[a.widget];
	if (!ctor) return value;
	const m =
		/^(?:(\d{4})-(\d\d)-(\d\d)T?)?(?:(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?)?$/.exec(
			value,
		);
	if (
		!m ||
		!!m[1] !== (a.widget !== "time") ||
		!!m[4] !== (a.widget !== "date")
	)
		throw Error("Invalid date or time.");
	const parts = [];
	if (m[1]) parts.push(+m[1], +m[2], +m[3]);
	if (m[4])
		parts.push(
			+m[4],
			+m[5],
			Number(m[6] ?? 0),
			Number((m[7] ?? "").padEnd(3, "0")),
		);
	return "(" + ctor + ".new " + parts.join(" ") + ")";
}
export function displayValue(a, code) {
	if (a.feeds.includes(code)) return code;
	if (a.widget === "boolean" && /^(True|False)$/.test(code))
		return booleanArgument[code.toLowerCase()];
	const signed =
		code.startsWith("(-") && code.endsWith(")") ? code.slice(1, -1) : code;
	if (numeric[a.widget]?.test(signed)) return signed;
	const ctor = constructors[a.widget];
	if (ctor && code.startsWith("(" + ctor + ".new ") && code.endsWith(")")) {
		const p = code.slice(ctor.length + 6, -1).split(" ");
		const date =
			a.widget !== "time"
				? p
						.splice(0, 3)
						.map((v, i) => v.padStart(i ? 2 : 4, "0"))
						.join("-")
				: "";
		const time =
			a.widget !== "date" && p.length === 4
				? p
						.slice(0, 3)
						.map((v) => v.padStart(2, "0"))
						.join(":") +
					"." +
					p[3].padStart(3, "0")
				: "";
		const value = [date, time].filter(Boolean).join("T");
		try {
			if (literalCode(a, value) === code) return value;
		} catch {
			/* Keep other constructor expressions verbatim. */
		}
	}
	a.widget = "expression";
	return code;
}
