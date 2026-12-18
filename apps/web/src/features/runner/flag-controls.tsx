import { Package } from "lucide-react";

import type { ReactNode } from "react";

import { Button } from "@/ui/components/button";
import type { FlagKey } from "./command";
import { lockfileModesOf } from "./command";
import type { FlagControlProps } from "./controls";
import { FileControl } from "./file-control";
import { useWorkspace } from "./workspace";

/**
 * Offers the modes of the ecosystem `--file` belongs to. The command reads
 * another ecosystem's mode as a path, so the control shows it as one.
 */
function LockfileControl(props: FlagControlProps) {
	const { descriptor, value, isDisabled, onChange, onAttach } = props;

	return (
		<FileControl
			label={`--${descriptor.name}`}
			isDisabled={isDisabled}
			modes={lockfileModesOf(descriptor.ecosystem)}
			value={typeof value === "string" ? value : undefined}
			onChange={(path, file) => {
				onChange(path);
				onAttach(file);
			}}
		/>
	);
}

/**
 * `--spec` takes packages, and the form keeps those in one list that the
 * command writes as positional specs. The row points there rather than holding
 * a second list of its own.
 */
function SpecsLink() {
	const { focusSpecs } = useWorkspace();

	return (
		<Button data-jump-target size={"sm"} variant={"outline"} onClick={focusSpecs}>
			<Package aria-hidden />
			Edit packages
		</Button>
	);
}

/**
 * Flags whose control is not the one their type implies. A flag not named here
 * gets `FlagControl`.
 */
export const controlByFlag: Partial<Record<FlagKey, (props: FlagControlProps) => ReactNode>> = {
	npmLockfile: LockfileControl,
	pypiLockfile: LockfileControl,
	spec: SpecsLink,
};
