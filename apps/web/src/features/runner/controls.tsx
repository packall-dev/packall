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

	// Named for the flag. Base UI labels the switch with the text beside it, which would announce
	// "off, off".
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
 * A row of segments where exactly one is pressed. Keyed by label, because `ToggleGroup` values have
 * to be strings while a flag's can be `undefined`, `true` or `false`. Labels are unique within a
 * group.
 */
function Segmented(props: SegmentedProps) {
	const { label, options, value, isDisabled, onChange } = props;

	const selected = options.find((option) => option.value === value);
	// A jump lands on the current answer, where a second press changes nothing.
	const target = selected ?? options[0];

	function handleValueChange(labels: ReadonlyArray<string>) {
		// Base UI lets a pressed item be un-pressed. A segmented control always has an answer, so
		// pressing the current segment does nothing.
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
 * Independent values, entered one at a time, for repeatable flags such as `--platform` and
 * `--force-spec`.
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

/** One entered value, with a button to remove it. Also used for the package specs. */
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
 * A labelled row. The description sits behind the icon, because showing it inline would add a line
 * for every flag.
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
				"group/row grid scroll-mb-16 items-center gap-2 border-b border-terminal-line/40 py-2.5 " +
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
				{isExperimental && <ExperimentalMark className={"ml-2"} />}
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
						"text-[0.8em] text-terminal-dim transition-colors duration-150 " +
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
 * A caveat has its own marker, so the flags that behave differently here are visible while scanning
 * the list. The sentences live in `share.ts`.
 */
function CaveatIcon(props: CaveatIconProps) {
	const { name } = props;

	const caveat = caveatByName.get(name.slice(name.indexOf(":") + 1));
	if (caveat === undefined) return null;

	return (
		<HintIcon
			glyph={"!"}
			label={caveat}
			tone={"border-terminal-warning/40 text-terminal-warning hover:border-terminal-warning"}
		/>
	);
}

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

	// The descriptor writes a boolean dependency as `true`, which nobody types.
	return [
		dependency.value === undefined || dependency.value === true
			? `Only applies with --${dependency.flag}`
			: `Only applies with --${dependency.flag} ${String(dependency.value)}`,
	];
};

/**
 * Gives a 16px marker a 24px target. `after` starts inside the 1px border, so 5px
 * reaches 4px past it, and markers 8px apart (`ml-2`) have targets that meet but
 * never overlap.
 */
const markerClass =
	"relative ml-2 inline-flex h-4 cursor-help items-center border align-middle text-[10px] leading-none " +
	"after:absolute after:-inset-[5px]";

type PrefixMarkProps = {
	routing: NonNullable<FlagDescriptor["routing"]>;
};

const prefixMark = "{eco}:";

/** Marks a flag whose values take an ecosystem prefix, with the rule behind it. */
export function PrefixMark(props: PrefixMarkProps) {
	const { routing } = props;

	return (
		<Tooltip>
			<TooltipTrigger
				aria-label={`${prefixMark} ${routing.label}`}
				className={
					`${markerClass} rounded border-terminal-line px-1 font-mono text-terminal-dim ` +
					"hover:border-terminal-accent hover:text-terminal-accent"
				}
			>
				{prefixMark}
			</TooltipTrigger>
			<TooltipContent className={"max-w-xs whitespace-pre-line"}>
				{`${routing.label}\n\n${routing.help}`}
			</TooltipContent>
		</Tooltip>
	);
}

type HintProps = {
	/** The single character in the circle: `i` for the description, `!` for a caveat. */
	glyph: string;
	label: string;
	/** Colours, which are the whole difference between the two markers. */
	tone: string;
};

/**
 * Not a native `title`, which browsers do not show on keyboard focus or touch. Base UI's tooltip
 * opens on both.
 */
function HintIcon(props: HintProps) {
	const { glyph, label, tone } = props;

	return (
		<Tooltip>
			<TooltipTrigger
				aria-label={label}
				className={`${markerClass} w-4 shrink-0 justify-center rounded-full ${tone}`}
			>
				{glyph}
			</TooltipTrigger>
			{/* `describe` joins its paragraphs with blank lines; keep them. */}
			<TooltipContent className={"max-w-xs whitespace-pre-line"}>{label}</TooltipContent>
		</Tooltip>
	);
}
