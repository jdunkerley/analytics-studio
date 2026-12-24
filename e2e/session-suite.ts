import type { expect as Expect } from "@playwright/test";

export type StudioName = "Bike" | "Structured" | "Enso";

/** Somewhere a project does not yet do what the spec approved for all of them. */
export interface Difference {
	readonly id: string;
	readonly studio: StudioName;
	readonly interaction: number;
	/** What the project does now. The suite checks this too. */
	readonly today: string;
	/** Row of "Visible differences" in the session spec, if it has one. */
	readonly row?: number;
	/** The slice that removes the difference and its entry here. */
	readonly slice: number;
}
/** An interaction that a project has no capability or component for. */
export interface Skip {
	readonly studio: StudioName;
	readonly interaction: number;
	readonly reason: string;
}
type Check = (expect: typeof Expect) => Promise<unknown>;
/**
 * Check one thing that a project may do differently. `today` has to wait out anything
 * it sent, such as an edit or a query, before it passes. Otherwise a slow reply can
 * still change what it saw, and a difference that has gone would look as if it held.
 */
export type Behaves = (
	id: string,
	checks: { approved: Check; today: Check },
) => Promise<boolean>;

/**
 * Check one interaction against the approved behaviour, or against today's where
 * the difference is listed. `behaves` resolves to whether the approved behaviour is
 * in force, for steps that have to follow a different path until then.
 */
export function judge(
	studio: StudioName,
	interaction: number,
	differences: readonly Difference[],
	expect: typeof Expect,
) {
	const listed = differences.filter(
		(d) => d.studio === studio && d.interaction === interaction,
	);
	const checked = new Set<string>();
	const behaves: Behaves = async (id, { approved, today }) => {
		if (!listed.some((d) => d.id === id)) {
			await approved(expect);
			return true;
		}
		checked.add(id);
		const changed = await today(expect).then(
			() => undefined,
			(error: unknown) => ({ error }),
		);
		// `today` has waited for whatever it sent. This only covers rendering and small
		// delays after that.
		const gone = await approved(expect.configure({ timeout: 1000 })).then(
			() => true,
			() => false,
		);
		if (gone)
			throw Error(
				`${studio} now behaves as approved. Remove "${id}" for ${studio} from the known differences.`,
			);
		if (changed) throw changed.error;
		return false;
	};
	return {
		behaves,
		finish() {
			for (const { id } of listed)
				if (!checked.has(id))
					throw Error(
						`Interaction ${interaction} never checked "${id}" for ${studio}. Remove the entry or check it.`,
					);
		},
	};
}

/** Fail if a project can now do an interaction that it is excused from. */
export async function skipped(skip: Skip, possible: () => Promise<boolean>) {
	if (await possible())
		throw Error(
			`${skip.studio} can now do interaction ${skip.interaction}. Remove its skip.`,
		);
}
