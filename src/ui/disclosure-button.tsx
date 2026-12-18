import { Button } from "@base-ui/react/button";
import type { ReactNode } from "react";

interface DisclosureButtonProps {
	label: string;
	controls: string;
	expanded: boolean;
	onToggle: () => void;
	children: ReactNode;
}

export function DisclosureButton({
	label,
	controls,
	expanded,
	onToggle,
	children,
}: DisclosureButtonProps) {
	return (
		<Button
			type="button"
			className="disclosure"
			aria-label={label}
			title={label}
			aria-expanded={expanded}
			aria-controls={controls}
			onClick={onToggle}
		>
			{children}
		</Button>
	);
}
