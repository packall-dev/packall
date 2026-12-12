import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { FlagDescriptor } from "@packall/cli-core";
import { formatAlias } from "@packall/cli-core";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
import { Switch } from "@/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/components/tooltip";
import type { FlagValue } from "./command";
import { FileControl } from "./file-control";
import { createFilePicks } from "./file-picks";
import { caveatByName } from "./share";
import type { AttachedFile } from "./shell/session";

type ValueProps = {
	value: FlagValue;
	isDisabled: boolean;
	onChange: (value: FlagValue) => void;
};

type ControlProps = ValueProps & {
	descriptor: FlagDescriptor;
};

export type FlagControlProps = ControlProps & {
	/** Takes a file the control attached, for the terminal to be handed with the command. */
	onAttach: (file: AttachedFile | undefined) => void;
};

export function FlagControl(props: FlagControlProps) {
	const { descriptor, value, isDisabled, onChange, onAttach } = props;

	switch (descriptor.type._tag) {
		case "Boolean":
			return (
				<BooleanControl
					descriptor={descriptor}
					value={value}
					isDisabled={isDisabled}
					onChange={onChange}
				/>
			);
		case "Choice":
			return (
				<Segmented
					options={[
						{ label: "default", value: undefined },
						...descriptor.type.choices.map((choice) => ({
							label: choice,
							value: choice,
						})),
					]}
					value={value}
					isDisabled={isDisabled}
					onChange={onChange}
				/>
			);
		case "TextList":
			return (
				<ChipsControl
					descriptor={descriptor}
					value={value}
					isDisabled={isDisabled}
					onChange={onChange}
				/>
			);
		case "FileList":
			return (
				<FileListControl
					descriptor={descriptor}
					isDisabled={isDisabled}
					value={value}
					onAttach={onAttach}
					onChange={onChange}
				/>
			);
		case "Integer":
			return <NumberControl value={value} isDisabled={isDisabled} onChange={onChange} />;
		case "File":
			return (
				<FileControl
					isDisabled={isDisabled}
					value={typeof value === "string" ? value : undefined}
					onChange={(path, file) => {
						onChange(path);
						onAttach(file);
					}}
				/>
			);
		default:
			return (
				<TextControl
					placeholder={descriptor.metavar}
					value={value}
					isDisabled={isDisabled}
					onChange={onChange}
				/>
			);
	}
}

/**
 * A switch — plus a third position for the flag where absence means something.
 *
 * `--force` is the only one: absent means "ask me per file", which is not the
 * same as `--no-force` meaning "refuse". Collapsing that into a two-state
 * switch would quietly pick one of them on the user's behalf.
 */
function BooleanControl(props: ControlProps) {
	const { descriptor, value, isDisabled, onChange } = props;

	const isTriState = descriptor.type._tag === "Boolean" && descriptor.type.default === undefined;

	if (isTriState) {
		return (
			<Segmented
				options={[
					{ label: "ask", value: undefined },
					{ label: "always", value: true },
					{ label: "never", value: false },
				]}
				value={value}
				isDisabled={isDisabled}
				onChange={onChange}
			/>
		);
	}

	// Named for the flag, not for the state. Base UI wires the switch to the
	// text beside it, which would have it announce as "off — off".
	return (
		<label className={"inline-flex cursor-pointer items-center gap-2 text-sm"}>
			<Switch
				aria-label={`--${descriptor.name}`}
				checked={value === true}
				disabled={isDisabled}
				onCheckedChange={onChange}
			/>
			<span className={"text-terminal-dim"}>{value === true ? "on" : "off"}</span>
		</label>
	);
}

type SegmentedProps = {
	options: ReadonlyArray<{ label: string; value: FlagValue }>;
	value: FlagValue;
	isDisabled: boolean;
	onChange: (value: FlagValue) => void;
};

/**
 * A row of segments where exactly one is pressed.
 *
 * Keyed by label rather than by the flag value, because `ToggleGroup` values
 * have to be strings and a flag's can be `undefined`, `true` or `false` — and
 * `undefined` is a real, selectable answer here ("default", "ask"), not an
 * empty one. The labels are unique within each group, so they round-trip.
 */
function Segmented(props: SegmentedProps) {
	const { options, value, isDisabled, onChange } = props;

	const selected = options.find((option) => option.value === value);

	function handleValueChange(labels: ReadonlyArray<string>) {
		// Base UI lets the pressed item be un-pressed back to nothing. A
		// segmented control always has an answer, so a click on the current
		// segment is a no-op rather than a fourth, blank state.
		const [label] = labels;
		if (label === undefined) return;

		const option = options.find((item) => item.label === label);
		if (option !== undefined) onChange(option.value);
	}

	return (
		<ToggleGroup
			disabled={isDisabled}
			spacing={0}
			value={selected === undefined ? [] : [selected.label]}
			variant={"outline"}
			onValueChange={handleValueChange}
		>
			{options.map((option) => (
				<ToggleGroupItem key={option.label} size={"sm"} value={option.label}>
					{option.label}
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}

function NumberControl(props: ValueProps) {
	const { value, isDisabled, onChange } = props;

	return (
		<Input
			className={"w-40"}
			disabled={isDisabled}
			type={"number"}
			value={typeof value === "number" ? value : ""}
			onChange={(event) =>
				onChange(event.target.value === "" ? undefined : Number(event.target.value))
			}
		/>
	);
}

type TextProps = ValueProps & {
	placeholder?: string | undefined;
};

function TextControl(props: TextProps) {
	const { placeholder, value, isDisabled, onChange } = props;

	return (
		<Input
			className={"w-72"}
			disabled={isDisabled}
			placeholder={placeholder ?? ""}
			type={"text"}
			value={typeof value === "string" ? value : ""}
			onChange={(event) =>
				onChange(event.target.value === "" ? undefined : event.target.value)
			}
		/>
	);
}

/**
 * Independent values, entered one at a time.
 *
 * `--platform` and `--force-spec` are both repeatable, and both are lists of
 * things rather than one string with separators inside it. Typing `win32,linux`
 * into a text box is how somebody discovers that PowerShell rewrites it.
 */
function ChipsControl(props: ControlProps) {
	const { descriptor, value, isDisabled, onChange } = props;

	const items: ReadonlyArray<string> = Array.isArray(value) ? value : [];

	return (
		<div className={"flex flex-wrap items-center gap-1"}>
			{items.map((item, index) => (
				<Chip
					key={item}
					isDisabled={isDisabled}
					label={item}
					onRemove={() => onChange(items.filter((_, at) => at !== index))}
				/>
			))}
			<Input
				aria-description={
					descriptor.routing === undefined ? undefined : describe(descriptor, false)
				}
				aria-label={`--${descriptor.name}`}
				className={"w-28"}
				disabled={isDisabled}
				placeholder={"add…"}
				type={"text"}
				onKeyDown={(event) => {
					if (event.key !== "Enter") return;
					event.preventDefault();

					const entry = event.currentTarget.value.trim();
					if (entry.length === 0 || items.includes(entry)) return;

					onChange([...items, entry]);
					event.currentTarget.value = "";
				}}
			/>
		</div>
	);
}

type FileListProps = ControlProps & {
	onAttach: (file: AttachedFile) => void;
};

/**
 * Attached files, each one a chip.
 *
 * A file attached under a name already in the list replaces it, because the
 * name is the path the command reads.
 */
function FileListControl(props: FileListProps) {
	const { descriptor, value, isDisabled, onChange, onAttach } = props;

	const inputRef = useRef<HTMLInputElement>(null);

	const names: ReadonlyArray<string> = Array.isArray(value) ? value : [];

	const [picks] = useState(createFilePicks);

	// The list as it is now, for a read that finishes after it has changed.
	const latestNames = useRef(names);

	useEffect(() => {
		latestNames.current = names;
	});

	function write(next: ReadonlyArray<string>) {
		// Kept here as well as by the effect, so that two reads finishing
		// before the next render do not both start from the same list.
		latestNames.current = next;
		onChange(next);
	}

	async function handleFiles(picked: ReadonlyArray<File>) {
		// Emptied so that a file removed from the list can be picked again.
		if (inputRef.current !== null) inputRef.current.value = "";

		const files = await picks.read(picked);

		// A chip appears only once its file is attached, so Run never names a
		// file the terminal does not have yet.
		for (const file of files) onAttach(file);
		write([...new Set([...latestNames.current, ...files.map((file) => file.name)])]);
	}

	function handleRemove(name: string) {
		// Before the list changes, so a read still pending for this name
		// cannot bring the chip back.
		picks.remove(name);
		write(latestNames.current.filter((other) => other !== name));
	}

	return (
		<div className={"flex flex-wrap items-center gap-1"}>
			{names.map((name) => (
				<Chip
					key={name}
					isDisabled={isDisabled}
					label={name}
					onRemove={() => handleRemove(name)}
				/>
			))}

			<input
				ref={inputRef}
				multiple
				className={"hidden"}
				disabled={isDisabled}
				type={"file"}
				onChange={(event) => void handleFiles([...(event.target.files ?? [])])}
			/>

			<Button
				aria-description={describe(descriptor, false)}
				disabled={isDisabled}
				size={"sm"}
				variant={"outline"}
				onClick={() => inputRef.current?.click()}
			>
				attach files…
			</Button>
		</div>
	);
}

type ChipProps = {
	label: string;
	isDisabled?: boolean | undefined;
	onRemove: () => void;
};

/**
 * One entered value, with the way to take it back out.
 *
 * Exported because the package specs on the builder are the same thing a size
 * larger, and two hand-rolled copies of a chip is how they drift apart.
 */
export function Chip(props: ChipProps) {
	const { label, isDisabled = false, onRemove } = props;

	return (
		<Badge className={"gap-1 bg-terminal-accent/15 text-terminal-accent"} variant={"secondary"}>
			{label}
			<Button
				aria-label={`remove ${label}`}
				className={
					"size-3.5 p-0 text-terminal-dim hover:bg-transparent hover:text-terminal-ink"
				}
				disabled={isDisabled}
				size={"icon-xs"}
				variant={"ghost"}
				onClick={onRemove}
			>
				×
			</Button>
		</Badge>
	);
}

type RowProps = {
	descriptor: FlagDescriptor;
	isDisabled: boolean;
	/** Set when the command bundles nothing from the flag's ecosystem. The control stays usable. */
	isInactive: boolean;
	children: ReactNode;
};

/**
 * A labelled row.
 *
 * The description lives behind the icon rather than under the flag name. It is
 * the same text `--help` prints, so repeating it inline costs a line of vertical
 * space per flag — twenty-eight of them — to say something the user can already
 * read in the terminal on the same page.
 */
export function ControlRow(props: RowProps) {
	const { descriptor, isDisabled, isInactive, children } = props;

	return (
		<div
			className={
				"grid items-center gap-2 border-b border-terminal-line/40 py-2.5 sm:grid-cols-[15rem_1fr]"
			}
		>
			{/*
			 * The icons are inline, after the name, so that they follow the last
			 * word of a name that wraps. As flex items beside it they sat at the
			 * far edge of the box, which a wrapped name fills.
			 */}
			{/*
			 * An inactive flag stays editable, so only its name is muted, to the
			 * theme's readable grey. The hints beside it are what explain why.
			 */}
			<div className={`text-balance ${isDisabled ? "opacity-40" : ""}`}>
				<code
					className={`text-sm ${isInactive ? "text-terminal-dim" : "text-terminal-accent"}`}
				>
					<span className={"whitespace-nowrap"}>{`--${descriptor.name}`}</span>
					{descriptor.alias === undefined ? null : (
						<span className={"text-terminal-dim"}>
							{", "}
							<span className={"whitespace-nowrap"}>
								{formatAlias(descriptor.alias)}
							</span>
						</span>
					)}
				</code>
				<EcosystemTag ecosystem={descriptor.ecosystem} />
				<HintIcon
					glyph={"i"}
					label={describe(descriptor, isInactive)}
					tone={
						"border-terminal-line text-terminal-dim " +
						"hover:border-terminal-accent hover:text-terminal-accent"
					}
				/>
				<CaveatIcon name={descriptor.name} />
				{descriptor.routing === undefined ? null : (
					<span className={"mt-1 block font-mono text-xs text-terminal-dim"}>
						{descriptor.routing.label}
					</span>
				)}
			</div>
			<div className={"flex items-center"}>{children}</div>
		</div>
	);
}

type CaveatIconProps = {
	name: string;
};

/**
 * A caveat gets its own marker rather than another paragraph inside the
 * description, so that the flags which behave differently here are *visible*
 * while scanning the list — which is the question somebody has — instead of
 * being a difference you could only find by opening all twenty-eight tooltips.
 * The sentences live in `share.ts`, because they are facts about sharing.
 */
function CaveatIcon(props: CaveatIconProps) {
	const { name } = props;

	const caveat = caveatByName.get(name);
	if (caveat === undefined) return null;

	return (
		<HintIcon
			glyph={"!"}
			label={caveat}
			// Two ambers, because one cannot be read on both papers:
			// 400 disappears into a white background and 600 goes
			// muddy on a near-black one.
			tone={
				"border-amber-600/40 text-amber-600 hover:border-amber-600 " +
				"dark:border-amber-400/40 dark:text-amber-400 dark:hover:border-amber-400"
			}
		/>
	);
}

type EcosystemTagProps = {
	ecosystem: string | undefined;
};

/** The ecosystem that owns a flag, beside its name. */
function EcosystemTag(props: EcosystemTagProps) {
	const { ecosystem } = props;

	if (ecosystem === undefined) return null;

	return (
		<span
			className={
				"ml-1.5 rounded border border-terminal-line px-1 align-middle font-mono " +
				"text-[10px] text-terminal-dim"
			}
		>
			{ecosystem}
		</span>
	);
}

/** The description, plus what the flag's own text cannot know. */
const describe = (descriptor: FlagDescriptor, isInactive: boolean): string =>
	[
		descriptor.description,
		...(descriptor.routing === undefined ? [] : [descriptor.routing.help]),
		...ecosystemNote(descriptor, isInactive),
		...dependencyNote(descriptor.dependsOn),
	].join("\n\n");

const ecosystemNote = (descriptor: FlagDescriptor, isInactive: boolean): ReadonlyArray<string> => {
	const { ecosystem, type } = descriptor;
	if (ecosystem === undefined) return [];
	if (!isInactive) return [`Only applies to ${ecosystem} packages`];

	const note =
		`Only applies to ${ecosystem} packages, and this command bundles none. ` +
		"It stays in the command and the link, and changes nothing that is bundled.";
	const namesFile = (type._tag === "File" || type._tag === "FileList") && type.mustExist;

	// The parser still checks the path before any backend runs.
	return namesFile ? [`${note} A file it names must still exist, or the run stops.`] : [note];
};

const dependencyNote = (dependency: FlagDescriptor["dependsOn"]): ReadonlyArray<string> => {
	if (dependency === undefined) return [];

	// `true` is how a boolean dependency is written in the descriptor, but
	// "--all-versions true" is not how anybody types it.
	return [
		dependency.value === undefined || dependency.value === true
			? `Only applies with --${dependency.flag}`
			: `Only applies with --${dependency.flag} ${String(dependency.value)}`,
	];
};

type HintProps = {
	/** The single character in the circle: `i` for the description, `!` for a caveat. */
	glyph: string;
	label: string;
	/** Colours, which are the whole difference between the two markers. */
	tone: string;
};

/**
 * A hint, one hover or focus away.
 *
 * This was a native `title` for a while, on the reasoning that it is the one
 * tooltip needing no JavaScript that works everywhere. The first half is true;
 * the second is not. `title` is shown on keyboard focus in no engine but IE,
 * and on touch in none at all — so on a phone, or for anyone navigating by
 * `Tab`, twenty-eight flag descriptions were simply unreachable. Base UI's
 * tooltip opens on `focus-visible` and on touch, and that is why it is here.
 */
function HintIcon(props: HintProps) {
	const { glyph, label, tone } = props;

	return (
		<Tooltip>
			<TooltipTrigger
				aria-label={label}
				className={
					"ml-1.5 inline-flex size-4 shrink-0 cursor-help items-center justify-center " +
					"align-middle " +
					`rounded-full border text-[10px] leading-none ${tone}`
				}
			>
				{glyph}
			</TooltipTrigger>
			{/* `describe` joins its paragraphs with blank lines; keep them. */}
			<TooltipContent className={"max-w-xs whitespace-pre-line"}>{label}</TooltipContent>
		</Tooltip>
	);
}
