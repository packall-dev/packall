/**
 * Composing a command, and running it.
 *
 * The controls, the command line and the terminal are three views of one state:
 * change a control and the command changes under it, press Run and that exact
 * command is what executes. Nothing is translated on the way — `toArgv` hands
 * the array straight to the same parser `bin.js` uses.
 *
 * The form is `@tanstack/react-form` over `defaultValues`, which is derived
 * from `descriptors` by a mapped type. So the field names, their types and
 * their defaults all come from the CLI's own declaration, and a flag added
 * there appears here without anything in this file changing.
 */

import { useForm, useSelector } from "@tanstack/react-form";
import { Clipboard, ClipboardCheck } from "lucide";
import { Play, X } from "lucide-react";
import { MorphIcon } from "morphicons/react";

import type { ReactNode, RefObject } from "react";
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import type { FlagDescriptor } from "@packall/cli";
import { FlagGroup, quoteArgument } from "@packall/cli";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/components/tooltip";
import { ArtifactPanel } from "./artifact-panel";
import type { FlagKey } from "./command";
import { defaultValues, flagEntries, isEnabled, toDisplay } from "./command";
import type { CommandState } from "./command";
import { Chip, ControlRow, FlagControl } from "./controls";
import { FileControl } from "./file-control";
import { toSearchString } from "./share";
import type { Artifact } from "./shell/artifacts";
import { createArtifactStore } from "./shell/artifacts";
import { DOWNLOAD } from "./shell/commands";
import type { AttachedFile } from "./shell/session";
import type { RunRequest } from "./terminal";
import { CommandTerminal } from "./terminal";

const groups = [
	{ group: FlagGroup.Input, title: "Input" },
	{ group: FlagGroup.Selection, title: "Selection" },
	{ group: FlagGroup.Output, title: "Output" },
	{ group: FlagGroup.Registry, title: "Registry" },
	{ group: FlagGroup.Other, title: "Other" },
] as const;

/** The modes `--lockfile` accepts, alongside a path. */
const LOCKFILE_MODES = ["detect", "off", "npm", "pnpm", "bun"] as const;

type Props = {
	/** The command to open with — a link's, when the page was opened with one. */
	initial?: CommandState | undefined;
	/** Called when the composed command changes, for whoever owns the URL. */
	onChange?: (state: CommandState) => void;
};

export function Builder(props: Props) {
	const { initial, onChange } = props;

	// Empty, and it is a deliberate blank — until a link says otherwise. A
	// prefilled `react@18.2.0` makes the page look like a demo of itself: the
	// command is already written, so the first thing anybody does is run
	// somebody else's, and the control that matters most is the one they never
	// touched. A link is the opposite case: somebody wrote that command *for*
	// the person opening it.
	const [specs, setSpecs] = useState<ReadonlyArray<string>>(initial?.specs ?? []);
	const [request, setRequest] = useState<RunRequest | undefined>(undefined);
	const [files, setFiles] = useState<ReadonlyArray<AttachedFile>>([]);

	const form = useForm({ defaultValues: initial?.values ?? defaultValues });
	const values = useSelector(form.store, (state) => state.values);

	// One store for the life of the page, because that is how long the
	// artifacts live: they are files in a filesystem that exists in this tab
	// and nowhere else, and a reload is the thing that ends both.
	const artifacts = useMemo(createArtifactStore, []);

	const state = { specs, values };
	const display = toDisplay(state);
	const search = toSearchString(state);

	// The command, sent out as text rather than as the object it is built from:
	// `state` is a new object every render, and an effect that depended on it
	// would fire on every one of them. Two commands that write the same link are
	// the same command as far as anybody outside this component is concerned.
	const announce = useEffectEvent(() => onChange?.(state));

	useEffect(() => announce(), [search]);

	// The one thing Run waits for, and it is not a policy.
	//
	// `packall` with no packages and no `--file` has nothing to bundle — the CLI
	// says so and exits, which is correct and is also a wasted click. This is a
	// property of the command rather than a guess about what somebody wants,
	// which is what separates it from the layout gate that used to live here:
	// that one counted specs and refused runs the terminal will now happily stop
	// and ask a question in the middle of. Copy stays live regardless, because
	// an incomplete command is still worth taking somewhere else to finish.
	const hasInput = specs.length > 0 || (typeof values.file === "string" && values.file !== "");

	/**
	 * Back to an empty command line.
	 *
	 * `defaultValues` rather than a bare `form.reset()`: the form's own defaults
	 * are whatever the *link* opened with, so resetting to those would put
	 * somebody back at the command they were trying to get out of. The CLI's
	 * defaults are what an empty prompt means.
	 *
	 * **`keepDefaultValues` is what makes it stick**, and without it this
	 * silently half-works: clearing appears to do nothing to the flags. Passing
	 * values to `reset` also *rewrites* the form's defaults, and `useForm` calls
	 * `form.update(options)` on the very next render with the options object
	 * this component passes — which still names the link's values. `update`
	 * finds a defaults change on an untouched form, which is exactly the
	 * condition it exists to handle, and puts every flag back. Keeping the
	 * defaults where they were leaves the two agreeing, so nothing is restored.
	 *
	 * The URL empties on its own, because the effect above is watching the
	 * command rather than the button.
	 */
	function handleClear() {
		setSpecs([]);
		form.reset(defaultValues, { keepDefaultValues: true });
	}

	return (
		<div className={"space-y-6"}>
			<SpecInput specs={specs} onChange={setSpecs} />

			<CommandBlock
				display={display}
				search={search}
				blockedReason={
					hasInput ? undefined : "Add a package, or attach a --file, to run this."
				}
				onClear={handleClear}
				onRun={() => setRequest({ line: display })}
			/>

			{/*
			 * Always present, and live from the moment the page loads: it is a
			 * shell, not a result panel. Hiding it until somebody pressed Run
			 * would make typing a command the harder of the two ways in, when
			 * it is the one that generalises to a real machine.
			 */}
			<CommandTerminal artifacts={artifacts} files={files} request={request} />

			<ArtifactPanel
				store={artifacts}
				onDelete={(chosen) => setRequest({ line: commandOver("rm", chosen) })}
				onDownload={(chosen) => setRequest({ line: commandOver(DOWNLOAD, chosen) })}
			/>

			{groups.map(({ group, title }) => (
				<section key={group}>
					<h2 className={"text-xs tracking-widest text-terminal-dim uppercase"}>
						{title}
					</h2>
					<div className={"mt-2"}>
						{flagEntries
							.filter(([, descriptor]) => descriptor.group === group)
							.map(([key, descriptor]) => {
								const isDisabled = !isEnabled(descriptor, values);

								return (
									<form.Field key={key} name={key}>
										{(field) => (
											<ControlRow
												descriptor={descriptor}
												isDisabled={isDisabled}
											>
												{takesFile(key, descriptor) ? (
													<FileControl
														isDisabled={isDisabled}
														modes={
															key === "lockfile"
																? LOCKFILE_MODES
																: undefined
														}
														value={
															typeof field.state.value === "string"
																? field.state.value
																: undefined
														}
														onChange={(value, file) => {
															field.handleChange(value);
															setFiles((current) =>
																attach(current, file),
															);
														}}
													/>
												) : (
													<FlagControl
														descriptor={descriptor}
														isDisabled={isDisabled}
														value={field.state.value}
														onChange={(value) =>
															field.handleChange(value)
														}
													/>
												)}
											</ControlRow>
										)}
									</form.Field>
								);
							})}
					</div>
				</section>
			))}
		</div>
	);
}

type SpecInputProps = {
	specs: ReadonlyArray<string>;
	onChange: (specs: ReadonlyArray<string>) => void;
};

function SpecInput(props: SpecInputProps) {
	const { specs, onChange } = props;

	return (
		<div>
			<h2 className={"text-xs tracking-widest text-terminal-dim uppercase"}>Packages</h2>
			<div className={"mt-2 flex flex-wrap items-center gap-1"}>
				<Input
					className={"w-56"}
					placeholder={"lodash, react@19.2.8…"}
					type={"text"}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();

						const entry = event.currentTarget.value.trim();
						if (entry.length === 0 || specs.includes(entry)) return;

						onChange([...specs, entry]);
						event.currentTarget.value = "";
					}}
				/>
				{specs.map((spec, index) => (
					<Chip
						key={spec}
						label={spec}
						onRemove={() => onChange(specs.filter((_, at) => at !== index))}
					/>
				))}
			</div>
		</div>
	);
}

type CommandBlockProps = {
	display: string;
	/**
	 * The query string this command composes to.
	 *
	 * Not used to *build* anything — the address bar is already showing it, and
	 * that is the whole reason there is no copy-link button here. It is read only
	 * to know whether there is a command to clear.
	 */
	search: string;
	/** Set when the command cannot run yet, and says why. Copy is never blocked. */
	blockedReason?: string | undefined;
	onRun: () => void;
	onClear: () => void;
};

/**
 * The command, and the three things you can do with it.
 *
 * Shown whether or not it is runnable, because the command is the thing the
 * page is for: somebody who cannot run it here can still copy it and run it
 * where it matters.
 *
 * **There is no copy-link button, and that is the point of the URL following
 * the controls.** A fourth icon here would copy what the address bar is already
 * displaying, which every browser already copies in one gesture. Sharing did
 * not lose anything by losing the button; the link is the page you are on.
 */
function CommandBlock(props: CommandBlockProps) {
	const { display, search, blockedReason, onRun, onClear } = props;

	const commandRef = useRef<HTMLPreElement>(null);
	const isClipped = useIsClipped(commandRef, display);

	const [hasCopied, setHasCopied] = useState(false);

	// One line, ellipsised rather than scrolled. A command block that scrolls
	// sideways hides its own end behind a gesture nobody makes, and `--platform
	// win32,linux --force-spec tsdown esbuild` is past the width of this column
	// long before it is past what somebody wants to read.
	const command = (
		<pre ref={commandRef} className={"truncate p-3 pr-28 text-sm"}>
			<code>
				<span className={"text-terminal-dim"}>{"$ "}</span>
				{display}
			</code>
		</pre>
	);

	return (
		<div className={"rounded border border-terminal-line"}>
			<div className={"relative"}>
				{/*
				 * The tooltip has something to say only while the line is cut
				 * short, so only its *content* is conditional. Swapping the
				 * trigger in and out instead — which is the obvious way to write
				 * this — cannot work: it remounts the `pre`, the observer below
				 * fires on the element that just left the DOM with a width of
				 * zero, and the answer flips straight back to "not clipped".
				 * Measured rather than guessed either way, because a tooltip
				 * repeating a line you are already reading is a box that appears
				 * whenever the pointer crosses the middle of the page.
				 */}
				<Tooltip>
					<TooltipTrigger render={command} />
					{isClipped ? (
						<TooltipContent
							className={"block max-w-xl font-mono whitespace-pre-wrap"}
							side={"bottom"}
						>
							{wrapPerArgument(display)}
						</TooltipContent>
					) : null}
				</Tooltip>

				<div
					className={"absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1"}
				>
					{/*
					 * Clearing, and it is one action rather than two: the command
					 * and the URL are the same thing now, so putting the controls
					 * back where they started is also what empties the address
					 * bar. Disabled when there is nothing to clear — an enabled
					 * button that does nothing is a button you have to press to
					 * find out.
					 *
					 * Furthest from Run on purpose. They are the two ends of the
					 * same row, and one of them throws away what the other is
					 * about to use.
					 */}
					<Tooltip>
						<TooltipTrigger
							render={
								<span className={"inline-flex"}>
									<Button
										size={"icon-xs"}
										variant={"ghost"}
										className={"text-terminal-dim hover:text-foreground"}
										disabled={search.length === 0}
										onClick={onClear}
									>
										<X className={"size-3.5"} />
									</Button>
								</span>
							}
						/>
						<TooltipContent side={"top"}>
							{search.length === 0
								? "Nothing to clear"
								: "Clear the command, and the link to it"}
						</TooltipContent>
					</Tooltip>

					<Button
						size={"icon-xs"}
						variant={"ghost"}
						className={"text-terminal-dim hover:text-foreground"}
						onClick={() => {
							void navigator.clipboard.writeText(display).then(() => {
								setHasCopied(true);
								setTimeout(() => setHasCopied(false), 2000);
								return;
							});
						}}
					>
						<MorphIcon
							icon={hasCopied ? ClipboardCheck : Clipboard}
							className={"size-3.5"}
						/>
					</Button>

					<Tooltip>
						<TooltipTrigger
							render={
								<span className={"inline-flex"}>
									<Button
										size={"icon-xs"}
										variant={"ghost"}
										className={"text-terminal-dim"}
										disabled={blockedReason !== undefined}
										onClick={onRun}
									>
										<Play className={"size-3.5"} />
									</Button>
								</span>
							}
						/>
						<TooltipContent side={"top"}>
							{blockedReason ?? "Run the command in the terminal"}
						</TooltipContent>
					</Tooltip>
				</div>
			</div>
		</div>
	);
}

/**
 * A command line that only ever wraps between its arguments.
 *
 * CSS cannot express this, which is worth knowing before trying. A line breaks
 * at every opportunity the text offers, and a command line is full of them:
 * `--force-spec` may break after either hyphen, `18.2.0` after either dot, and
 * `30000` is broken by `break-all` alone. `word-break: keep-all` does not help —
 * it governs CJK, and measured here it produced the identical four lines,
 * splitting `--platform` into `--` and `platform` exactly as before. There is no
 * property that says "these characters are one word".
 *
 * So the words are made structural: each argument is a `nowrap` span, and the
 * only break opportunities left are the spaces between them. The spaces are
 * real characters rather than a flex `gap`, so selecting the tooltip and copying
 * it still yields a command somebody can paste.
 *
 * Split on spaces, which means a quoted argument containing one is two spans.
 * That is invisible — the space is still there and still where a break may
 * fall — and the alternative is a second argument parser on the display path.
 */
const wrapPerArgument = (display: string): ReactNode =>
	display.split(" ").map((argument, index) => (
		// The index *is* the identity: these are positions on one command line,
		// rebuilt from scratch whenever the command changes, and two `--platform`
		// arguments are distinguishable by nothing else.
		// eslint-disable-next-line react/no-array-index-key
		<Fragment key={index}>
			{index === 0 ? "" : " "}
			<span className={"whitespace-nowrap"}>{argument}</span>
		</Fragment>
	));

/**
 * Whether an element's content is wider than the room it has.
 *
 * Asked of the element rather than counted in characters: the width that
 * matters is the rendered one, and it changes with the window, the font and the
 * browser's zoom. Re-measured when either the text or the box changes, which is
 * the whole of what can make the answer wrong.
 */
const useIsClipped = (ref: RefObject<HTMLElement | null>, text: string): boolean => {
	const [isClipped, setIsClipped] = useState(false);

	useEffect(() => {
		const element = ref.current;
		if (element === null) return;

		const measure = () => setIsClipped(element.scrollWidth > element.clientWidth);

		measure();

		const observer = new ResizeObserver(measure);
		observer.observe(element);

		return () => observer.disconnect();
	}, [ref, text]);

	return isClipped;
};

/**
 * A command over some artifacts, quoted for the shell that will parse it.
 *
 * One command taking several paths rather than several commands, because that
 * is what the shell already does and it is what somebody would type.
 */
const commandOver = (command: string, artifacts: ReadonlyArray<Artifact>): string =>
	[command, ...artifacts.map((artifact) => quoteArgument(artifact.path))].join(" ");

/** Replaces any file of the same name, so re-attaching does not accumulate. */
const attach = (
	current: ReadonlyArray<AttachedFile>,
	file: AttachedFile | undefined,
): ReadonlyArray<AttachedFile> =>
	file === undefined ? current : [...current.filter((item) => item.name !== file.name), file];

/** `--file` and `--npmrc` take a path; `--lockfile` takes a mode *or* a path. */
const takesFile = (key: FlagKey, descriptor: FlagDescriptor): boolean =>
	descriptor.type._tag === "File" || key === "lockfile";
