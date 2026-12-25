import { useCallback, useRef, useState } from "react";

interface Problem {
	readonly text: string;
	readonly attempt: number;
}
/** Why something that the user asked for did not happen. Report nothing to clear it. */
export function useProblem() {
	const attempts = useRef(0);
	const [problem, set] = useState<Problem>();
	const report = useCallback((text?: string) => {
		set(text ? { text, attempt: ++attempts.current } : undefined);
	}, []);
	return [problem, report] as const;
}
/** Each problem is a new element. Otherwise a screen reader stays silent when the same
 * thing is refused again for the same reason. */
export const ProblemAlert = ({ problem }: { problem?: Problem }) =>
	problem && (
		<p key={problem.attempt} role="alert">
			{problem.text}
		</p>
	);
