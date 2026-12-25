import type { ComponentProps } from "react";

/** A **+** on the canvas. With a reason it is disabled and explains why, which matters more
 * than what it would do. */
export function PlusButton({
	reason,
	disabled,
	title,
	...props
}: ComponentProps<"button"> & { reason?: string }) {
	return (
		<>
			<button
				type="button"
				{...props}
				disabled={disabled || !!reason}
				title={reason ?? title}
			/>
			{reason && <span className="sr-only">{reason}</span>}
		</>
	);
}
