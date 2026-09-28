import { Package } from "lucide-react";

import type { ReactNode } from "react";

import { Button } from "@/ui/components/button";
import type { FlagKey } from "./command";
import type { FlagControlProps } from "./controls";
import { FileControl } from "./file-control";
import { useWorkspace } from "./workspace";

/** The modes `--lockfile` accepts, alongside a path. */
const LOCKFILE_MODES = ["detect", "off", "npm", "pnpm", "bun"] as const;

/** `--lockfile` takes a mode or a path, so it is a path control with modes beside it. */
function LockfileControl(props: FlagControlProps) {
	const { value, isDisabled, onChange, onAttach } = props;

	return (
		<FileControl
			isDisabled={isDisabled}
			modes={LOCKFILE_MODES}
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
		<Button size={"sm"} variant={"outline"} onClick={focusSpecs}>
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
	lockfile: LockfileControl,
	spec: SpecsLink,
};
