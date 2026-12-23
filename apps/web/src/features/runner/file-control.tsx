import { useRef } from "react";

import { Button } from "@/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
import { readAttachment } from "./file-picks";
import type { AttachedFile } from "./shell/session";

type Props = {
	/** The flag's name, for the modes as a group and the attach button. */
	label: string;
	/** A filename once a file is attached. */
	value: string | undefined;
	isDisabled: boolean;
	/** Modes offered alongside attaching, for `--lockfile`, which takes a mode or a path. */
	modes?: ReadonlyArray<string> | undefined;
	onChange: (value: string | undefined, file: AttachedFile | undefined) => void;
};

export function FileControl(props: Props) {
	const { label, value, isDisabled, modes, onChange } = props;

	const inputRef = useRef<HTMLInputElement>(null);

	const isAttached = value !== undefined && !(modes ?? []).includes(value);

	function handleRemove() {
		onChange(modes === undefined ? undefined : modes[0], undefined);
		if (inputRef.current !== null) inputRef.current.value = "";
	}

	return (
		<div className={"flex flex-wrap items-center gap-2"}>
			{modes === undefined ? null : (
				<ToggleGroup
					spacing={0}
					variant={"outline"}
					aria-label={label}
					disabled={isDisabled}
					value={isAttached || value === undefined ? [] : [value]}
					onValueChange={(selected) => {
						const [mode] = selected;
						if (mode !== undefined) onChange(mode, undefined);
					}}
				>
					{modes.map((mode) => (
						<ToggleGroupItem key={mode} size={"sm"} value={mode}>
							{mode}
						</ToggleGroupItem>
					))}
				</ToggleGroup>
			)}

			<input
				ref={inputRef}
				className={"hidden"}
				type={"file"}
				disabled={isDisabled}
				onChange={(event) => {
					const file = event.target.files?.[0];
					if (file === undefined) return;

					// Read in the page, without an upload or a request.
					void readAttachment(file).then((attachment) =>
						onChange(attachment.path, attachment),
					);
				}}
			/>

			{/* Outside the `ToggleGroup`, because it opens a dialog that may be cancelled
			    rather than picking a value. The group's `value` is `[]` while a file is
			    attached. */}
			<Button
				data-jump-target
				size={"sm"}
				variant={"outline"}
				className={
					isAttached
						? "border-terminal-accent bg-terminal-accent/20 text-terminal-accent"
						: ""
				}
				disabled={isDisabled}
				// Names the flag too: the modes that would name it are absent for manifests.
				aria-label={`${isAttached ? value : "attach a file…"}, ${label}`}
				onClick={() => inputRef.current?.click()}
			>
				{isAttached ? value : "attach a file…"}
			</Button>

			{isAttached ? (
				<Button
					className={"text-terminal-dim hover:text-terminal-ink"}
					size={"sm"}
					variant={"ghost"}
					disabled={isDisabled}
					onClick={handleRemove}
				>
					remove
				</Button>
			) : null}
		</div>
	);
}
