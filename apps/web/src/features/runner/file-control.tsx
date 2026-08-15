/**
 * Attaching a file.
 *
 * The file is read here and kept here. It is never uploaded, and the run that
 * uses it gets a filesystem containing exactly the files you attached — which
 * is why the disclaimer can say what it says.
 *
 * `--lockfile` is the awkward one: it takes a *mode* (`detect`, `off`, or a
 * package manager) or a path. So its control is both — the modes as segments,
 * and an attach button that switches it to the file you chose. Splitting that
 * into two controls would mean explaining which one wins.
 *
 * The attach button sits outside the `ToggleGroup` rather than in it: pressing
 * a segment picks a value, whereas pressing this opens a file dialog that may
 * be cancelled. Attaching is what clears the group's selection, which the empty
 * `value` array below says directly.
 */

import { useRef } from "react";

import { Button } from "@/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
import type { AttachedFile } from "./shell/session";

type Props = {
	/** The value the flag currently carries — a filename once one is attached. */
	value: string | undefined;
	isDisabled: boolean;
	/** Modes offered alongside attaching, for `--lockfile`. */
	modes?: ReadonlyArray<string> | undefined;
	onChange: (value: string | undefined, file: AttachedFile | undefined) => void;
};

export function FileControl(props: Props) {
	const { value, isDisabled, modes, onChange } = props;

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
					void file.text().then((content) => {
						return void onChange(file.name, { name: file.name, content });
					});
				}}
			/>

			<Button
				className={
					isAttached
						? "border-terminal-accent bg-terminal-accent/20 text-terminal-accent"
						: ""
				}
				disabled={isDisabled}
				size={"sm"}
				variant={"outline"}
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
