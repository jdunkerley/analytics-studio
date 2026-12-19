import { cancellable } from "./session.js";

// Sum squared distances from each of 64 candidate thresholds.
// The oracle expands the square rather than looping over candidates.
function cost(x) {
	return 64 * x * x - 2 * x * 2016 + 85344;
}
// Both workers receive the same immutable operation inputs. No project source is executed.
const input = [384, 212, 161, 98];
const cases = ["chain", "fork", "costly", "shared"];
const versions = {
	base: { minimum: 200, first: 384 },
	number: { minimum: 160, first: 384 },
	source: { minimum: 200, first: 100 },
	boundary: { minimum: 212, first: 384 },
	high: { minimum: 300, first: 384 },
	empty: { minimum: 500, first: 384 },
};
function results(minimum, first, copies, sibling) {
	const values = [first, ...input.slice(1)];
	const matching = values.filter((x) => x >= minimum);
	return {
		count: copies * matching.length,
		total: copies * matching.reduce((a, b) => a + b, 0),
		sibling: sibling
			? copies *
				values.reduce((n, x) => n + (sibling === "costly" ? cost(x) : x * x), 0)
			: null,
	};
}

async function run(engine, policy) {
	const start = performance.now();
	const driver = await (engine === "local"
		? import("./local.js")
		: import("./duck.js"));
	let runtime = cancellable(await driver.open());
	const openMs = performance.now() - start;
	let previous;
	let cached;
	async function evaluate(version, copies, fork, counts) {
		const { minimum, first } = versions[version];
		const full = policy === "full";
		const source =
			full ||
			!previous ||
			first !== previous.first ||
			copies !== previous.copies;
		const threshold = full || !previous || minimum !== previous.minimum;
		const filter = source || threshold;
		const sibling = Boolean(fork && (source || previous?.fork !== fork));
		for (const [step, dirty] of Object.entries({
			source,
			threshold,
			filter,
			total: filter,
			sibling,
		})) {
			if (dirty) counts[step] = (counts[step] ?? 0) + 1;
		}
		const before = performance.now();
		const partial = await runtime.evaluate({
			column: "Trips",
			costly: fork === "costly",
			minimum,
			first,
			copies,
			source,
			threshold,
			filter,
			sibling,
		});
		const ms = performance.now() - before;
		cached = { ...cached, ...partial };
		if (filter && (!("total" in partial) || !("count" in partial)))
			throw Error("Missing filter result");
		if (sibling && !("sibling" in partial)) throw Error("Missing sibling");
		if (!fork) cached.sibling = null;
		previous = { first, minimum, copies, fork };
		const expected = results(minimum, first, copies, fork);
		for (const key of Object.keys(expected)) {
			if (cached[key] !== expected[key])
				throw Error(JSON.stringify({ key, cached, expected }));
		}
		return ms;
	}
	await evaluate("base", 1, false, {});
	const firstMs = performance.now() - start;
	for (const version of ["boundary", "number", "high", "empty", "base"])
		await evaluate(version, 1, false, {});
	const samples = [];
	const memory = [];
	let maxGap = 0;
	let last = performance.now();
	const pulse = setInterval(() => {
		const now = performance.now();
		maxGap = Math.max(maxGap, now - last);
		last = now;
	}, 5);
	for (const scenario of cases) {
		const fork =
			scenario === "chain" ? null : scenario === "costly" ? "costly" : "simple";
		const version = scenario === "shared" ? "source" : "number";
		const copies = 25000;
		await evaluate("base", copies, fork, {});
		memory.push(await runtime.memory());
		const times = [];
		const counts = {};
		for (let i = 0; i < 23; i++) {
			const record = i >= 3;
			const ms = await evaluate(version, copies, fork, record ? counts : {});
			if (record) times.push(ms);
			await evaluate("base", copies, fork, {});
		}
		times.sort((a, b) => a - b);
		samples.push({
			scenario,
			median: times[9] + (times[10] - times[9]) / 2,
			p95: times[18],
			counts,
		});
	}
	clearInterval(pulse);
	let error;
	try {
		await runtime.evaluate({ filter: true, column: "Trip" });
	} catch (e) {
		error = e.message;
	}
	if (!error) throw Error("Bad filter accepted");
	// Submit just the expensive aggregate against the populated table.
	const pending = runtime.evaluate({ sibling: true, costly: true }).then(
		() => "completed",
		(err) => err.name,
	);
	await runtime.close();
	if ((await pending) !== "AbortError")
		throw Error("Pending operation was not cancelled");
	const restart = performance.now();
	runtime = cancellable(await driver.open());
	previous = undefined;
	cached = undefined;
	await evaluate("base", 1, false, {});
	const recoveryMs = performance.now() - restart;
	await runtime.close();
	return { memory, openMs, firstMs, samples, error, maxGap, recoveryMs };
}
window.run = run;
