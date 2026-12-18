import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { FlagDescriptor } from "@packall/host/cli";
import { formatAlias } from "@packall/host/cli";
import { Badge } from "@/ui/components/badge";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
import { Switch } from "@/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@/ui/components/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/components/tooltip";
import { cn } from "@/ui/lib/utils";
import type { FlagValue } from "./command";
import { EcosystemTag, ecosystemColor } from "./ecosystem-tag";
import { ExperimentalMark } from "./experimental-mark";
import { FileControl } from "./file-control";
import { createFilePicks, mergePicks } from "./file-picks";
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
					label={`--${descriptor.name}`}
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
			return (
				<NumberControl
					descriptor={descriptor}
					value={value}
					isDisabled={isDisabled}
					onChange={onChange}
				/>
			);
		case "File":
			return (
				<FileControl
					label={`--${descriptor.name}`}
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
					descriptor={descriptor}
					value={value}
					isDisabled={isDisabled}
					onChange={onChange}
				/>
			);
	}
}

function BooleanControl(props: ControlProps) {
	const { descriptor, value, isDisabled, onChange } = props;

	const isTriState = descriptor.type._tag === "Boolean" && descriptor.type.default === undefined;

	if (isTriState) {
		return (
			<Segmented
				label={`--${descriptor.name}`}
				options={
					descriptor.name === "force"
						? [
								{ label: "ask", value: undefined },
								{ label: "always", value: true },
								{ label: "never", value: false },
							]
						: [
								{ label: "default", value: undefined },
								{ label: "on", value: true },
								{ label: "off", value: false },
							]
				}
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
				data-jump-target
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
	/** The flag's name, for the group as a whole. */
	label: string;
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
	const { label, options, value, isDisabled, onChange } = props;

	const selected = options.find((option) => option.value === value);
	// A jump lands on the current answer, where a second press changes nothing.
	const target = selected ?? options[0];

	function handleValueChange(labels: ReadonlyArray<string>) {
		// Base UI lets the pressed item be un-pressed back to nothing. A
		// segmented control always has an answer, so a click on the current
		// segment is a no-op rather than a fourth, blank state.
		const [pressed] = labels;
		if (pressed === undefined) return;

		const option = options.find((item) => item.label === pressed);
		if (option !== undefined) onChange(option.value);
	}

	return (
		<ToggleGroup
			aria-label={label}
			disabled={isDisabled}
			spacing={0}
			value={selected === undefined ? [] : [selected.label]}
			variant={"outline"}
			onValueChange={handleValueChange}
		>
			{options.map((option) => (
				<ToggleGroupItem
					key={option.label}
					data-jump-target={option === target ? "" : undefined}
					size={"sm"}
					value={option.label}
				>
					{option.label}
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}

function NumberControl(props: ControlProps) {
	const { descriptor, value, isDisabled, onChange } = props;

	return (
		<Input
			data-jump-target
			aria-label={`--${descriptor.name}`}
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

function TextControl(props: ControlProps) {
	const { descriptor, value, isDisabled, onChange } = props;

	return (
		<Input
			data-jump-target
			aria-label={`--${descriptor.name}`}
			className={"w-72"}
			disabled={isDisabled}
			placeholder={descriptor.metavar ?? ""}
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
			{/* A jump lands here rather than on a chip's remove button. */}
			<Input
				data-jump-target
				aria-description={
					descriptor.routing === undefined ? undefined : describeInput(descriptor)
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
		write(mergePicks(latestNames.current, files));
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
				data-jump-target
				aria-description={describeInput(descriptor)}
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
	/** Lets another control scroll to and focus this row. */
	id?: string | undefined;
	descriptor: FlagDescriptor;
	isDisabled: boolean;
	isExperimental?: boolean | undefined;
	/** Off where the row sits under its plugin's name, which already says who owns it. */
	isOwnerShown?: boolean | undefined;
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
	const {
		id,
		descriptor,
		isDisabled,
		isExperimental = false,
		isOwnerShown = true,
		children,
	} = props;

	return (
		<div
			className={
				"group/row grid scroll-mt-32 scroll-mb-16 items-center gap-2 border-b border-terminal-line/40 py-2.5 " +
				"@min-[28rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @min-[42rem]:grid-cols-[15rem_1fr]"
			}
			id={id}
		>
			{/*
			 * The icons are inline, after the name, so that they follow the last
			 * word of a name that wraps. As flex items beside it they sat at the
			 * far edge of the box, which a wrapped name fills.
			 */}
			<div className={`min-w-0 text-balance ${isDisabled ? "opacity-40" : ""}`}>
				<code className={"text-sm text-terminal-accent"}>
					<FlagName ecosystem={descriptor.ecosystem} name={descriptor.name} />
					{descriptor.alias === undefined ? null : (
						<span className={"text-terminal-dim"}>
							{", "}
							<span className={"whitespace-nowrap"}>
								{formatAlias(descriptor.alias)}
							</span>
						</span>
					)}
				</code>
				{isOwnerShown && descriptor.ecosystem !== undefined && (
					<EcosystemTag ecosystem={descriptor.ecosystem} />
				)}
				{descriptor.routing === undefined ? null : (
					<PrefixMark routing={descriptor.routing} />
				)}
				{isExperimental && <ExperimentalMark className={"ml-1.5"} />}
				<HintIcon
					glyph={"i"}
					label={describe(descriptor)}
					tone={
						"border-terminal-line text-terminal-dim " +
						"hover:border-terminal-accent hover:text-terminal-accent"
					}
				/>
				<CaveatIcon name={descriptor.name} />
			</div>
			<div data-control className={"flex min-w-0 flex-wrap items-center"}>
				{children}
			</div>
		</div>
	);
}

type FlagNameProps = {
	name: string;
	ecosystem: string | undefined;
};

/**
 * A flag's name, with a plugin's `ecosystem:` prefix smaller and dimmed. It takes
 * the ecosystem's colour while the row is hovered or holds focus.
 */
function FlagName(props: FlagNameProps) {
	const { name, ecosystem } = props;

	const prefix = ecosystem === undefined ? "" : `${ecosystem}:`;
	if (prefix === "" || !name.startsWith(prefix))
		return <span className={"whitespace-nowrap"}>{`--${name}`}</span>;

	return (
		<span className={"whitespace-nowrap"}>
			--
			<span className={ecosystemColor(ecosystem ?? "")}>
				{/* `text-current` takes the colour of the span around it. */}
				<span
					className={
						"text-[0.8em] text-terminal-dim/75 transition-colors duration-150 " +
						"group-focus-within/row:text-current group-hover/row:text-current"
					}
				>
					{prefix}
				</span>
			</span>
			{name.slice(prefix.length)}
		</span>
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

	const caveat = caveatByName.get(name.slice(name.indexOf(":") + 1));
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

/** The description, plus what the flag's own text cannot know. */
const describe = (descriptor: FlagDescriptor): string =>
	[
		descriptor.description,
		...(descriptor.ecosystem === undefined
			? []
			: [`Only applies to ${descriptor.ecosystem} packages`]),
		...dependencyNote(descriptor),
	].join("\n\n");

/** What an input's own description adds: the prefix rule its row's tag shows. */
const describeInput = (descriptor: FlagDescriptor): string =>
	[
		describe(descriptor),
		...(descriptor.routing === undefined ? [] : [descriptor.routing.help]),
	].join("\n\n");

const dependencyNote = (descriptor: FlagDescriptor): ReadonlyArray<string> => {
	const dependency = descriptor.dependsOn;
	if (dependency === undefined) return [];
	if (dependency.flag === "file") {
		if (descriptor.name === "prod")
			return ["Applies with a manifest, --print-config or --save-config."];
		const prefix = descriptor.name.includes(":") ? descriptor.ecosystem + ":" : "";
		return [`Requires --${prefix}file. Omitted from the command and link without it.`];
	}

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
type PrefixMarkProps = {
	routing: NonNullable<FlagDescriptor["routing"]>;
	/** Off where the rule is already written out beside the tag. */
	isInteractive?: boolean;
};

const prefixTag =
	"ml-1.5 inline-flex h-4 items-center rounded border border-terminal-line px-1 align-middle font-mono text-[10px] leading-none text-terminal-dim";

/** Marks a flag whose values take an ecosystem prefix, with the rule behind it. */
export function PrefixMark(props: PrefixMarkProps) {
	const { routing, isInteractive = true } = props;

	if (!isInteractive)
		return (
			<>
				<span aria-hidden className={cn(prefixTag, "mr-1.5 ml-0")}>
					{"{eco}:"}
				</span>
				<span className={"sr-only"}>{`${routing.label}: `}</span>
			</>
		);

	return (
		<Tooltip>
			<TooltipTrigger
				aria-label={routing.label}
				className={cn(
					prefixTag,
					"cursor-help hover:border-terminal-accent hover:text-terminal-accent",
				)}
			>
				{"{eco}:"}
			</TooltipTrigger>
			<TooltipContent className={"max-w-xs whitespace-pre-line"}>
				{`${routing.label}\n\n${routing.help}`}
			</TooltipContent>
		</Tooltip>
	);
}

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
