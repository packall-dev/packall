import { ChevronDown, ChevronRight, Plug } from "lucide-react";

import type { KeyboardEvent } from "react";
import { useId, useRef, useState } from "react";

import type { PreviewChannel } from "@/configs/deployment.config";
import { deploymentConfig } from "@/configs/deployment.config";
import { cn } from "@/ui/lib/utils";
import type { FlagKey } from "./command";
import { flagEntries } from "./command";
import type { RunnerPlugin } from "./plugins";

const previewBadges = {
	next: "Next",
	preview: "Preview",
} as const satisfies Record<PreviewChannel, string>;

const nameByKey = new Map(flagEntries.map(([key, descriptor]) => [key, descriptor.name]));

type Props = {
	plugin: RunnerPlugin;
	onJump: (key: FlagKey) => void;
};

/**
 * What a plugin is, and which core flags it reads. A column beside the
 * plugin's flags on a wide canvas, and one Details disclosure above them on a
 * narrow one. The `@min-[29rem]` breakpoint is the one at which
 * `ConfigurePanel` gives it that column.
 */
export function PluginDetails(props: Props) {
	const { plugin, onJump } = props;

	const [isOpen, setIsOpen] = useState(false);
	// Open in the side column. On a narrow canvas the toggle is hidden and the
	// text sits inside Details, which starts closed.
	const [isAboutOpen, setIsAboutOpen] = useState(true);
	const bodyId = useId();
	const aboutId = useId();

	return (
		<aside
			aria-label={`${plugin.id} plugin details`}
			className={cn(
				"min-w-0 rounded-md border border-terminal-line bg-terminal-raised/60 px-2.5 text-xs [overflow-wrap:anywhere] text-terminal-dim",
				// Sticks where it starts, right below ConfigurePanel's sticky header,
				// so it stays put however tall the flags beside it are. The offset is
				// the header's height and the 0.75rem above this column, less the scroll
				// region's top padding.
				"@min-[29rem]:sticky @min-[29rem]:top-[calc(var(--configure-head)-0.25rem)] @min-[29rem]:col-start-2 @min-[29rem]:row-start-1 @min-[29rem]:self-start @min-[29rem]:p-3 lg:@min-[29rem]:top-[calc(var(--configure-head)-0.75rem)]",
				"@min-[43rem]:p-4",
			)}
		>
			<button
				aria-controls={bodyId}
				aria-expanded={isOpen}
				className={cn(
					"flex min-h-11 w-full items-center gap-2 font-mono text-xs text-terminal-ink",
					isOpen && "mb-2.5 border-b border-terminal-line",
					"@min-[29rem]:hidden",
				)}
				type={"button"}
				onClick={() => setIsOpen(!isOpen)}
			>
				<Plug aria-hidden className={"size-3.5 text-terminal-accent"} />
				Details
				{isOpen ? (
					<ChevronDown aria-hidden className={"ml-auto size-3.5"} />
				) : (
					<ChevronRight aria-hidden className={"ml-auto size-3.5"} />
				)}
			</button>

			<div
				className={cn(!isOpen && "hidden", "pb-2.5 @min-[29rem]:block @min-[29rem]:pb-0")}
				id={bodyId}
			>
				<section className={"flex flex-col gap-1.5"}>
					<h3 className={"text-xs font-medium text-terminal-ink"}>Uses core flags</h3>
					<CoreFlagList key={plugin.id} keys={plugin.coreFlags} onJump={onJump} />
				</section>

				<footer
					className={
						"mt-2.5 border-t border-terminal-line pt-2.5 @min-[29rem]:mt-3 @min-[29rem]:pt-1.5"
					}
				>
					<button
						aria-controls={aboutId}
						aria-expanded={isAboutOpen}
						className={
							"hidden min-h-7.5 w-full items-center gap-2 pt-1 text-left font-mono text-xs " +
							"hover:text-terminal-accent focus-visible:text-terminal-accent aria-expanded:text-terminal-ink " +
							"@min-[29rem]:flex"
						}
						type={"button"}
						onClick={() => setIsAboutOpen(!isAboutOpen)}
					>
						<span
							aria-hidden
							className={
								"inline-grid size-4 shrink-0 place-items-center rounded-full border border-current text-[10px] leading-none"
							}
						>
							i
						</span>
						{`About ${plugin.id}`}
						<ChevronDown
							aria-hidden
							className={cn("ml-auto size-3.5 shrink-0", isAboutOpen && "rotate-180")}
						/>
					</button>

					<div className={cn(!isAboutOpen && "@min-[29rem]:hidden")} id={aboutId}>
						<p className={"text-xs text-balance text-terminal-ink @min-[29rem]:mt-2"}>
							{plugin.description}
						</p>
						<p
							className={
								"mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-[11px]"
							}
						>
							<span>{plugin.kind}</span>
							<span aria-hidden>·</span>
							<span className={"whitespace-nowrap"}>{`v${plugin.version}`}</span>
							{deploymentConfig.previewChannel === undefined ? null : (
								<span
									className={
										"rounded border border-terminal-line px-1 text-[10px] tracking-wider uppercase"
									}
									title={"This page comes from a preview build of the site"}
								>
									{previewBadges[deploymentConfig.previewChannel]}
									<span className={"sr-only"}> site build</span>
								</span>
							)}
						</p>
					</div>
				</footer>
			</div>
		</aside>
	);
}

type ListProps = {
	keys: ReadonlyArray<FlagKey>;
	onJump: (key: FlagKey) => void;
};

/** The first few flags, and the rest behind a disclosure. Three fit as they are. */
function CoreFlagList(props: ListProps) {
	const { keys, onJump } = props;

	const [isOpen, setIsOpen] = useState(false);
	const toggleRef = useRef<HTMLButtonElement>(null);
	const listId = useId();

	if (keys.length === 0) return <p>None</p>;

	const shown = keys.length === 3 ? keys : keys.slice(0, 2);
	const rest = keys.slice(shown.length);

	function handleKeyDown(event: KeyboardEvent) {
		if (event.key !== "Escape" || !isOpen) return;
		setIsOpen(false);
		toggleRef.current?.focus();
	}

	const flag = (key: FlagKey) => (
		<li key={key}>
			<button
				onKeyDown={handleKeyDown}
				className={
					"min-h-6.5 text-left font-mono text-xs text-terminal-dim underline decoration-terminal-line underline-offset-3 " +
					"hover:text-terminal-accent focus-visible:text-terminal-accent"
				}
				type={"button"}
				onClick={() => onJump(key)}
			>
				{`--${nameByKey.get(key) ?? key}`}
			</button>
		</li>
	);

	return (
		<div>
			<ul className={"flex flex-wrap gap-x-3 gap-y-1 @min-[29rem]:flex-col"}>
				{shown.map(flag)}
			</ul>
			{rest.length === 0 ? null : (
				<>
					<button
						ref={toggleRef}
						aria-controls={listId}
						aria-expanded={isOpen}
						className={
							"mt-1 flex min-h-8 items-center gap-1 font-mono text-xs " +
							"hover:text-terminal-accent aria-expanded:text-terminal-accent"
						}
						type={"button"}
						onClick={() => setIsOpen(!isOpen)}
						onKeyDown={handleKeyDown}
					>
						{`and ${String(rest.length)} more`}
						<span className={"sr-only"}> core flags</span>
						<ChevronDown aria-hidden className={cn("size-3", isOpen && "rotate-180")} />
					</button>
					<ul
						className={cn(
							"flex flex-wrap gap-x-3 gap-y-1 @min-[29rem]:flex-col",
							!isOpen && "hidden",
						)}
						id={listId}
					>
						{rest.map(flag)}
					</ul>
				</>
			)}
		</div>
	);
}
