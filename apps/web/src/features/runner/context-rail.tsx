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
	/** The route decides whether running also means navigating. */
	onRun: () => void;
};

/**
 * The whole column, mounted from `lg` up. Below that, `layouts/runner` places `CommandBlock` and
 * `WorkspaceDetails` separately.
 */
export function ContextRail(props: Props) {
	const { onRun } = props;

	const { specs, setSpecs, hasInput } = useWorkspace();

	return (
		<div className={"flex flex-col gap-6"}>
			{/* Not `WorkspaceDetails`, because here the command sits directly under the
			    packages that compose it. */}
			<Packages specs={specs} onChange={setSpecs} />

			<CommandBlock />

			<FlagSummary />

			<Artifacts />

			{/* Sticks to the foot of the rail, so a long artifact list cannot push Run out of
			    view. The negative margins and matching padding take the opaque background to
			    the rail's edges, or rows would show through the gutters. The offset is
			    `-bottom-6` because sticky stops at the scrollport's content edge, which the
			    rail's `py-6` insets by 24px. */}
			<section
				className={"sticky -bottom-6 -mx-5 mt-auto -mb-6 bg-background px-5 pt-3 pb-6"}
			>
				<SectionLabel icon={Zap}>Actions</SectionLabel>
				<div className={"mt-3"}>
					<WorkspaceActions isBlocked={!hasInput} onRun={onRun} />
				</div>
				<SessionNotice className={"mt-3"} />
			</section>
		</div>
	);
}

/**
 * Everything in the rail except the command and the actions, in the same order. A narrow screen
 * shows it in the scroll region under the canvas, because the pinned band has room only for the
 * command.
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

/** Two sentences, because the command survives a reload in the address bar and the files do not. */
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

/** The package list comes first, because the command cannot run without it. */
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
 * The command on one line, or expanded to all of them. The toggle keeps the whole command on screen
 * while something else is in use, which a tooltip cannot.
 *
 * The URL follows the controls, so the address bar already holds the link and there is no copy-link
 * button here.
 */
export function CommandBlock() {
	const { display } = useWorkspace();

	const commandRef = useRef<HTMLPreElement>(null);
	const isClipped = useIsClipped(commandRef, display);

	const [isExpanded, setIsExpanded] = useState(false);
	const { state: copyState, copy } = useCopy();

	// One line, ellipsised rather than scrolled sideways, until it is expanded. The prompt is
	// `select-none`, so selecting the line gives something to paste. A browser may ignore a
	// clipboard request, and selecting always works.
	//
	// On a narrow screen a long command would push the tabs and the Run button below the frame, so
	// it stops at a fifth of the viewport and scrolls. `tabIndex` lets the keyboard scroll it.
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

						{/* The word changes with the icon, because a small tick is easy to miss
						    and a failed copy has to look different from a successful one. */}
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
				{/* Only the content is conditional. Swapping the trigger would remount the
				    `pre`, and the observer would then measure the element that left the DOM as
				    zero wide and report that nothing is clipped. */}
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
 * Run comes first and alone on its row, and Clear is last and furthest from it, because it throws
 * away what Run is about to use.
 *
 * Mounted in the rail on a wide screen and in the bar at the foot of a narrow one.
 */
export function WorkspaceActions(props: ActionsProps) {
	const { isBlocked, onRun } = props;

	const { search, clear } = useWorkspace();

	const { state: shareState, copy } = useCopy();

	/* No label here: the rail puts `Actions` over them, and the bar at the foot of a narrow
	   screen needs none. */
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

	/* `nowrap`, one step in from `tracking-widest`, because two share a row and a wrapped label
	   makes its button taller than the others. */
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
 * Copies, and remembers for two seconds how it went, so a button can say so.
 *
 * `execCommand("copy")` is no fallback: it returns whether the command was dispatched, and can
 * report success after writing an empty string.
 *
 * `writeText` rejects when the document is not focused or the browser withholds the permission, so
 * both outcomes are handled.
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
 * A command line that wraps only between its arguments.
 *
 * No CSS property makes `--force-spec` or `18.2.0` one word, and `word-break: keep-all` governs CJK
 * alone. Each argument is a `nowrap` span instead. The spaces between them are real characters
 * rather than a flex `gap`, so a copied selection can be pasted.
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
 * Whether an element's content is wider than its box, measured because the rendered width changes
 * with the window, the font and the zoom. Measured again when the text or the box changes.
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
