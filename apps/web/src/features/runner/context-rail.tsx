import { Clipboard, ClipboardCheck, ClipboardX } from "lucide";
import { Check, Flag, Link2, Package, Play, RotateCcw, SquareTerminal, X, Zap } from "lucide-react";
import { MorphIcon } from "morphicons/react";

import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { Fragment, useEffect, useId, useRef, useState } from "react";

import { descriptors } from "@packall/cli";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/components/tooltip";
import { cn } from "@/ui/lib/utils";
import { Artifacts } from "./artifact-view";
import { SectionLabel } from "./chrome";
import { Chip, PrefixMark } from "./controls";
import { useWorkspace } from "./workspace";

type Props = {
	/** Runs the command. The route decides whether that also means navigating. */
	onRun: () => void;
};

/**
 * The whole column, for a screen wide enough to give it one.
 *
 * Below `lg` this is not mounted at all. The same regions are there, split
 * across the narrow layout by what each one is for: see `CommandBlock` and
 * `WorkspaceDetails` below, and `layouts/runner` for where they go.
 */
export function ContextRail(props: Props) {
	const { onRun } = props;

	const { specs, setSpecs, hasInput } = useWorkspace();

	return (
		<div className={"flex flex-col gap-6"}>
			{/*
			 * Written out rather than reusing `WorkspaceDetails`, because the
			 * order is not the same and the order is the point: here the command
			 * sits directly under the packages that compose it. On a narrow
			 * screen the command is pinned somewhere else entirely, so what is
			 * left closes up behind it.
			 */}
			<Packages specs={specs} onChange={setSpecs} />

			<CommandBlock />

			<FlagSummary />

			<Artifacts />

			{/*
			 * Stuck to the foot of the rail. It is a column with its own scroll,
			 * and twenty artifacts pushed Run off the bottom of it: the command
			 * was on screen and the button that runs it was not. `sticky` keeps
			 * it against the foot while everything above scrolls under. The
			 * negative margins and matching padding are what let the opaque
			 * background reach the rail's edges — without them the rows scroll
			 * through the gutters on either side.
			 *
			 * The offset is `-bottom-6` and not `bottom-0` because sticky sticks
			 * to the scrollport's *content* edge, which the rail's own `py-6`
			 * insets by 24px. At `bottom-0` the bar stopped that far short of the
			 * foot, and the list scrolled visibly through the strip underneath.
			 */}
			<section
				className={"sticky -bottom-6 -mx-5 mt-auto -mb-6 bg-background px-5 pt-3 pb-6"}
			>
				<SectionLabel icon={Zap}>Actions</SectionLabel>
				<div className={"mt-3"}>
					<WorkspaceActions isBlocked={!hasInput} onRun={onRun} />
				</div>
				{/* Under Share, which copies the URL this is about. */}
				<SessionNotice className={"mt-3"} />
			</section>
		</div>
	);
}

/**
 * Everything in the rail that is not the command line and not the actions.
 *
 * On a narrow screen this is what goes into the scroll region under the canvas.
 * The pinned band across the top of a phone can afford exactly one thing, and
 * that thing is the command — so the rest reads from here, below the output,
 * in the same order the rail has it.
 */
export function WorkspaceDetails() {
	const { specs, setSpecs } = useWorkspace();

	return (
		<div className={"flex flex-col gap-6"}>
			<Packages specs={specs} onChange={setSpecs} />

			<FlagSummary />

			<Artifacts />

			<SessionNotice />
		</div>
	);
}

/** What is set, and a way to unset each one. */
function FlagSummary() {
	const { flags, resetFlag } = useWorkspace();

	return (
		<section>
			<SectionLabel
				icon={Flag}
				trailing={
					<span className={"font-mono text-xs text-terminal-dim"}>
						{`${String(flags.length)} set`}
					</span>
				}
			>
				Selected flags
			</SectionLabel>

			<div className={"mt-3 flex flex-wrap items-start gap-1"}>
				{flags.length === 0 ? (
					<p className={"text-xs text-terminal-dim"}>
						Everything is at its default. The command is the short one.
					</p>
				) : (
					flags.map((flag) => (
						<Chip
							key={flag.key}
							label={flag.label}
							onRemove={() => resetFlag(flag.key)}
						/>
					))
				)}
			</div>
		</section>
	);
}

type SessionNoticeProps = {
	className?: string;
};

/**
 * The persistence boundary, said before somebody discovers it by pressing F5.
 *
 * Two sentences because there are two halves and they behave differently — one
 * is in the address bar and one is not.
 */
function SessionNotice(props: SessionNoticeProps) {
	const { className } = props;

	return (
		<p className={cn("text-xs text-pretty text-terminal-dim", className)}>
			Refresh restores only settings in the URL. Files and artifacts are cleared.
		</p>
	);
}

type PackagesProps = {
	specs: ReadonlyArray<string>;
	onChange: (specs: ReadonlyArray<string>) => void;
};

/**
 * What is being bundled.
 *
 * First, and in its own region, because it is the only input on the page that
 * is not a flag and the one thing without which the command cannot run. Enter
 * commits, which is what a chip input means everywhere else on this page.
 */
function Packages(props: PackagesProps) {
	const { specs, onChange } = props;

	const messageId = useId();
	const routingId = useId();
	const { routing } = descriptors.spec;

	const { specsInputRef, focusSpecs } = useWorkspace();

	const { duplicate, refuse, forgive } = useDuplicateRefusal(specs);

	function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		if (event.key !== "Enter") return;
		event.preventDefault();

		const entry = event.currentTarget.value.trim();
		if (entry.length === 0) return;

		// Text and focus stay: a refused spec is often one edit from the wanted
		// one, such as another version.
		if (specs.includes(entry)) return refuse(entry);

		forgive();
		onChange([...specs, entry]);
		event.currentTarget.value = "";
	}

	function handleClear() {
		onChange([]);

		// The button disables itself when the list empties, which would drop focus
		// to the page. Send it to the input, where the next package goes.
		focusSpecs();
	}

	return (
		<section>
			<SectionLabel
				adornment={<PrefixMark routing={routing} />}
				icon={Package}
				trailing={
					<Button
						aria-label={"Clear packages"}
						// The glyph, not the button, meets the edge the other counts and buttons end at.
						className={"-mr-2 text-terminal-dim hover:text-terminal-ink"}
						disabled={specs.length === 0}
						size={"icon-xs"}
						title={"Clear packages"}
						variant={"ghost"}
						onClick={handleClear}
					>
						<X aria-hidden className={"size-3.5"} />
					</Button>
				}
			>
				Packages
			</SectionLabel>

			<div className={"mt-3"}>
				<Input
					ref={specsInputRef}
					aria-describedby={
						duplicate === undefined ? routingId : `${routingId} ${messageId}`
					}
					aria-invalid={duplicate !== undefined}
					aria-label={"Packages"}
					className={"w-full"}
					placeholder={"lodash, react@19.2.8…"}
					type={"text"}
					onChange={forgive}
					onKeyDown={handleKeyDown}
				/>

				<DuplicateNotice id={messageId} refusal={duplicate} />
				{/* The rule the label's tag shows, read with the input. */}
				<p className={"sr-only"} id={routingId}>
					{`${routing.label}: ${routing.help}`}
				</p>

				{specs.length === 0 ? null : (
					<div className={"mt-2 flex flex-wrap items-center gap-1"}>
						{specs.map((spec, index) => (
							<Chip
								key={spec}
								label={spec}
								onRemove={() => onChange(specs.filter((_, at) => at !== index))}
							/>
						))}
					</div>
				)}
			</div>
		</section>
	);
}

type Refusal = { entry: string; attempt: number };

/**
 * The spec the last Enter was refused for, and how many refusals there have been.
 *
 * Each layout mounts its own `Packages` with its own refusal, so the input that
 * was typed into is the one that answers. The refusal ends when its spec leaves
 * `specs`, whichever layout removed it, so adding the spec again later does not
 * bring the old notice back.
 */
function useDuplicateRefusal(specs: ReadonlyArray<string>) {
	const [refusal, setRefusal] = useState<Refusal | undefined>(undefined);

	const duplicate = stillRefused(refusal, specs);

	// Reset during render, which React allows for a component's own state: an
	// effect would paint one frame with the stale notice first.
	if (duplicate !== refusal) setRefusal(duplicate);

	return {
		duplicate,
		refuse: (entry: string) => setRefusal((previous) => nextRefusal(previous, entry)),
		forgive: () => setRefusal(undefined),
	};
}

const stillRefused = (
	refusal: Refusal | undefined,
	specs: ReadonlyArray<string>,
): Refusal | undefined =>
	refusal !== undefined && specs.includes(refusal.entry) ? refusal : undefined;

const nextRefusal = (previous: Refusal | undefined, entry: string): Refusal => ({
	entry,
	attempt: (previous?.attempt ?? 0) + 1,
});

type DuplicateNoticeProps = {
	id: string;
	refusal: Refusal | undefined;
};

/**
 * Says a spec is already in the list.
 *
 * The live region is always in the tree: screen readers announce changes to a
 * region that exists, and may miss one that appears with its text. The `key`
 * replaces the line on each refused Enter, so a repeat is announced again.
 */
function DuplicateNotice(props: DuplicateNoticeProps) {
	const { id, refusal } = props;

	return (
		<p className={"text-xs text-pretty text-destructive"} id={id} role={"status"}>
			{refusal === undefined ? null : (
				<span key={refusal.attempt} className={"mt-2 block break-words"}>
					{`${refusal.entry} is already in the list.`}
				</span>
			)}
		</p>
	);
}

/**
 * The command, as one line or as all of them.
 *
 * **There is no copy-link button here**, and that is the point of the URL
 * following the controls: the address bar is already displaying the link.
 * Sharing has a button in the actions below only because copying an address bar
 * on a phone is four gestures rather than one.
 *
 * Expanded is a toggle rather than a tooltip. The tooltip is still there and
 * still measured — a truncated line you are hovering deserves an answer — but a
 * command you are checking against a flag list is a command you want to keep on
 * screen while you look at something else, and a tooltip closes when you leave.
 */
export function CommandBlock() {
	const { display } = useWorkspace();

	const commandRef = useRef<HTMLPreElement>(null);
	const isClipped = useIsClipped(commandRef, display);

	const [isExpanded, setIsExpanded] = useState(false);
	const { state: copyState, copy } = useCopy();

	// One line, ellipsised rather than scrolled, until asked otherwise. A
	// command block that scrolls sideways hides its own end behind a gesture
	// nobody makes, and `--platform win32,linux --force-spec tsdown esbuild` is
	// past the width of this column long before it is past what somebody wants
	// to read.
	//
	// `cursor-text` and a `select-none` prompt, so that dragging across the line
	// selects the command and not the `$` in front of it. That matters more than
	// it looks: the Copy button asks the *browser* to write the clipboard, and a
	// browser is allowed to resolve that request and do nothing — so selecting
	// the line and pressing Ctrl-C is the path that always works, and it should
	// yield something pasteable.
	//
	// Expanded on a narrow screen, the command sits in the runner's one-viewport
	// frame above the tabs and the Run button. A long one would push both below
	// the frame, so it stops at a fifth of the viewport and scrolls, and
	// `tabIndex` lets the keyboard scroll it.
	const command = (
		<pre
			ref={commandRef}
			aria-label={isExpanded ? "CLI command" : undefined}
			className={
				isExpanded
					? "cursor-text p-3 font-mono text-sm whitespace-pre-wrap text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none max-lg:not-short:max-h-[20dvh] max-lg:not-short:overflow-y-auto"
					: "cursor-text truncate p-3 font-mono text-sm text-terminal-ink"
			}
			role={isExpanded ? "region" : undefined}
			tabIndex={isExpanded ? 0 : undefined}
		>
			<code>
				<span className={"text-terminal-accent select-none"}>{"$ "}</span>
				{isExpanded ? wrapPerArgument(display) : display}
			</code>
		</pre>
	);

	return (
		<section>
			<SectionLabel
				icon={SquareTerminal}
				trailing={
					<>
						<RailButton
							isPressed={isExpanded}
							label={isExpanded ? "Collapse the command" : "Expand the command"}
							onClick={() => setIsExpanded((wasExpanded) => !wasExpanded)}
						>
							{isExpanded ? "Collapse" : "Expand"}
						</RailButton>

						{/*
						 * The word changes, not only the mark. A twelve pixel
						 * clipboard morphing into a clipboard with a tick in it
						 * is a difference you have to already be looking for,
						 * which made a copy that had worked indistinguishable
						 * from a button that had not — and there was no way at
						 * all to tell a *failed* copy from either.
						 */}
						<RailButton label={"Copy the Bash command"} onClick={() => copy(display)}>
							<MorphIcon icon={copyIcon[copyState]} className={"size-3"} />
							{copyLabel[copyState]}
						</RailButton>
					</>
				}
			>
				Bash command
			</SectionLabel>

			<div className={"mt-3 rounded-lg border border-terminal-line bg-terminal-screen"}>
				{/*
				 * The tooltip has something to say only while the line is cut
				 * short, so only its *content* is conditional. Swapping the
				 * trigger in and out instead — which is the obvious way to write
				 * this — cannot work: it remounts the `pre`, the observer below
				 * fires on the element that just left the DOM with a width of
				 * zero, and the answer flips straight back to "not clipped".
				 */}
				<Tooltip>
					<TooltipTrigger render={command} />
					{isClipped && !isExpanded ? (
						<TooltipContent
							className={"block max-w-xl font-mono whitespace-pre-wrap"}
							side={"bottom"}
						>
							{wrapPerArgument(display)}
						</TooltipContent>
					) : null}
				</Tooltip>
			</div>
		</section>
	);
}

type ActionsProps = {
	isBlocked: boolean;
	onRun: () => void;
};

/**
 * The three things to do with a composed command.
 *
 * Run is first and alone on its row, because it is the only one of the three
 * that does anything irreversible to the screen. Clear is last and furthest
 * from it: they are the two ends of the same row, and one of them throws away
 * what the other is about to use.
 *
 * Download all was a fourth and is not here any more. It acts on artifacts
 * rather than on the command, so it belongs on the artifacts' own rule beside
 * their count — and two buttons a column apart, one worded and one an icon,
 * doing the same thing to the same files, is one button too many.
 *
 * Exported because it has two homes and only ever one of them at a time: the
 * rail on a wide screen, the bar pinned to the foot of a narrow one. Every
 * value it needs comes from the workspace, so the second mount point is a tag
 * rather than a set of forwarded props.
 */
export function WorkspaceActions(props: ActionsProps) {
	const { isBlocked, onRun } = props;

	const { search, clear } = useWorkspace();

	const { state: shareState, copy } = useCopy();

	/*
	 * The buttons and no label. The rail puts `Actions` over them like every
	 * other region it holds; the bar at the foot of a narrow screen is a bar of
	 * actions and does not need to be told so.
	 */
	return (
		<div className={"grid grid-cols-2 gap-2"}>
			<button
				className={
					"col-span-2 flex items-center justify-center gap-2 rounded-lg bg-terminal-accent px-3 py-2 text-sm font-semibold text-primary-foreground transition-all duration-700 ease-fluid hover:opacity-90 focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none active:translate-y-px disabled:opacity-40"
				}
				disabled={isBlocked}
				title={
					isBlocked
						? "Add a package, attach an input file or select --print-config."
						: undefined
				}
				type={"button"}
				onClick={onRun}
			>
				<Play aria-hidden className={"size-3.5"} />
				Run command
			</button>

			<ActionButton
				icon={shareIcon[shareState]}
				label={shareLabel[shareState]}
				onClick={() => copy(window.location.href)}
			/>
			{/* Screen readers do not announce a button's new label. */}
			<p className={"sr-only"} role={"status"}>
				{shareStatus[shareState]}
			</p>

			<ActionButton
				icon={<RotateCcw aria-hidden className={"size-3.5"} />}
				isDisabled={search.length === 0}
				label={"Clear"}
				onClick={clear}
			/>
		</div>
	);
}

type ActionButtonProps = {
	icon: ReactNode;
	isDisabled?: boolean;
	label: string;
	onClick: () => void;
};

function ActionButton(props: ActionButtonProps) {
	const { icon, isDisabled = false, label, onClick } = props;

	/*
	 * `nowrap` and one step in from `tracking-widest`, because these sit two to
	 * a row in a rail a little over twenty rem wide, and a label four pixels too
	 * long for its half of it breaks across two lines and makes that one button
	 * taller than the ones beside it. `DOWNLOAD ALL` did exactly that before it
	 * moved to the artifact panel.
	 */
	return (
		<button
			className={
				"flex items-center justify-center gap-2 rounded-lg border border-terminal-line px-3 py-2 font-mono text-xs tracking-wider whitespace-nowrap text-terminal-dim uppercase transition-all duration-700 ease-fluid hover:border-terminal-dim hover:text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none active:translate-y-px disabled:opacity-40 disabled:hover:border-terminal-line disabled:hover:text-terminal-dim"
			}
			disabled={isDisabled}
			type={"button"}
			onClick={onClick}
		>
			{icon}
			{label}
		</button>
	);
}

type RailButtonProps = {
	isPressed?: boolean;
	label: string;
	onClick: () => void;
	children: ReactNode;
};

/** The small square buttons that sit on a section's rule. */
function RailButton(props: RailButtonProps) {
	const { isPressed = false, label, onClick, children } = props;

	return (
		<button
			aria-label={label}
			aria-pressed={isPressed}
			className={
				"flex items-center gap-1 rounded border border-terminal-line px-2 py-1 font-mono text-[0.6875rem] tracking-widest text-terminal-dim uppercase transition-all duration-700 ease-fluid hover:border-terminal-dim hover:text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none active:translate-y-px aria-pressed:border-terminal-accent aria-pressed:text-terminal-accent"
			}
			type={"button"}
			onClick={onClick}
		>
			{children}
		</button>
	);
}

type CopyState = "copied" | "failed" | "idle";

/**
 * Copy, and remember for two seconds how it went, so a button can say so.
 *
 * `navigator.clipboard.writeText` and nothing else. There was briefly an
 * `execCommand("copy")` fallback here for the cases `writeText` refuses, and it
 * was removed for the only reason that matters: **it reported success without
 * copying anything.** `execCommand` returns whether the command was dispatched,
 * not whether the clipboard changed — so with the document unfocused it handed
 * back `true` having written an empty string over whatever was there, and the
 * button said "Copied" about a clipboard it had just emptied. A fallback that
 * cannot tell you it failed is worse than no fallback, because the honest
 * failure is the thing that tells you to select the line and press Ctrl-C.
 *
 * Both outcomes are handled — the second argument to `then`, not a bare `void`.
 * `writeText` rejects for ordinary reasons that are nothing to do with this
 * code: the document is not focused, or the browser withholds the permission.
 * Unhandled, each of those was a silent no-op and a console warning.
 */
const useCopy = (): { state: CopyState; copy: (text: string) => void } => {
	const [state, setState] = useState<CopyState>("idle");

	function settle(next: CopyState) {
		setState(next);
		setTimeout(() => setState("idle"), 2000);
	}

	function copy(text: string) {
		void navigator.clipboard.writeText(text).then(
			() => settle("copied"),
			() => settle("failed"),
		);
	}

	return { state, copy };
};

const copyLabel: Record<CopyState, string> = {
	copied: "Copied",
	failed: "Failed",
	idle: "Copy",
};

const copyIcon: Record<CopyState, typeof Clipboard> = {
	copied: ClipboardCheck,
	failed: ClipboardX,
	idle: Clipboard,
};

const shareLabel: Record<CopyState, string> = {
	copied: "Link copied",
	failed: "Copy failed",
	idle: "Share",
};

const shareStatus: Record<CopyState, string> = {
	copied: "Link copied to the clipboard.",
	failed: "The link was not copied.",
	idle: "",
};

const shareIcon: Record<CopyState, ReactNode> = {
	copied: <Check aria-hidden className={"size-3.5"} />,
	failed: <X aria-hidden className={"size-3.5"} />,
	idle: <Link2 aria-hidden className={"size-3.5"} />,
};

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
 * real characters rather than a flex `gap`, so selecting it and copying still
 * yields a command somebody can paste.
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
