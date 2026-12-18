import { useRef } from "react";

import { Button } from "@/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
import { readAttachment } from "./file-picks";
import type { AttachedFile } from "./shell/session";

type Props = {
	/** The flag's name, for the modes as a group and the attach button. */
	label: string;
	/** The value the flag currently carries — a filename once one is attached. */
	value: string | undefined;
	isDisabled: boolean;
	/**
	 * Modes offered alongside attaching, for `--lockfile`, which takes a mode or
	 * a path. One control rather than two, so there is no question of which wins.
	 */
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
					aria-label={label}
					disabled={isDisabled}
					spacing={0}
					value={isAttached || value === undefined ? [] : [value]}
					variant={"outline"}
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
				disabled={isDisabled}
				type={"file"}
				onChange={(event) => {
					const file = event.target.files?.[0];
					if (file === undefined) return;

					// Read in the page. There is no upload, and no request is made.
					void readAttachment(file).then((attachment) =>
						onChange(attachment.path, attachment),
					);
				}}
			/>

			{/*
			 * Outside the `ToggleGroup`: a segment picks a value, and this opens a
			 * dialog that may be cancelled. Attaching is what empties the group's
			 * selection, which is why its `value` is `[]` while a file is attached.
			 */}
			<Button
				data-jump-target
				className={
					isAttached
						? "border-terminal-accent bg-terminal-accent/20 text-terminal-accent"
						: ""
				}
				disabled={isDisabled}
				size={"sm"}
				variant={"outline"}
				// Names the flag too: the modes that would name it are absent for manifests.
				aria-label={`${isAttached ? value : "attach a file…"}, ${label}`}
				onClick={() => inputRef.current?.click()}
			>
				{isAttached ? value : "attach a file…"}
			</Button>

			{isAttached ? (
				<Button
					className={"text-terminal-dim hover:text-terminal-ink"}
					disabled={isDisabled}
					size={"sm"}
					variant={"ghost"}
					onClick={handleRemove}
				>
					remove
				</Button>
			) : null}
		</div>
	);
}
