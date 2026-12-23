import { Select as Primitive } from "@base-ui/react/select";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

export const Select = Primitive.Root;
export const SelectTrigger = Primitive.Trigger;

export function SelectContent({
	label,
	children,
}: {
	label: string;
	children: ReactNode;
}) {
	return (
		<Primitive.Portal>
			<Primitive.Positioner
				className="select-positioner"
				align="end"
				sideOffset={6}
				alignItemWithTrigger={false}
			>
				<Primitive.Popup className="select-popup">
					<Primitive.List aria-label={label}>{children}</Primitive.List>
				</Primitive.Popup>
			</Primitive.Positioner>
		</Primitive.Portal>
	);
}

export function SelectItem({
	value,
	icon,
	children,
}: {
	value: string;
	icon: ReactNode;
	children: string;
}) {
	return (
		<Primitive.Item className="select-item" value={value}>
			{icon}
			<Primitive.ItemText>{children}</Primitive.ItemText>
			<Primitive.ItemIndicator className="select-check">
				<Check size={16} aria-hidden />
			</Primitive.ItemIndicator>
		</Primitive.Item>
	);
}
