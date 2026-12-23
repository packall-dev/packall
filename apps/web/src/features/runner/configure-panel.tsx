import { Plug, SlidersHorizontal } from "lucide-react";

import type { ReactNode } from "react";
import { useId, useRef } from "react";
import { flushSync } from "react-dom";

import { Setting } from "@packall/plugin";
import { cn } from "@/ui/lib/utils";
import type { FlagKey } from "./command";
import { flagEntries, flagForBuild, isEnabled } from "./command";
import { ControlRow, FlagControl } from "./controls";
import { ExperimentalMark } from "./experimental-mark";
import { controlByFlag } from "./flag-controls";
import { PluginDetails } from "./plugin-details";
import { coreEntries, runnerPlugins } from "./plugins";
import { SectionToggle } from "./section-toggle";
import { SettingsScope } from "./settings-scope";
import { useWorkspace } from "./workspace";

// In the order `--help` prints them.
const groups = [
	{ group: Setting.Group.Input, title: "Input" },
	{ group: Setting.Group.Selection, title: "Selection" },
	{ group: Setting.Group.Output, title: "Output" },
	{ group: Setting.Group.Registry, title: "Registry" },
	{ group: Setting.Group.Other, title: "Other" },
] as const;

const scopes = [
	{ scope: SettingsScope.Core, title: "Core", icon: SlidersHorizontal },
	{ scope: SettingsScope.Plugins, title: "Plugins", icon: Plug },
] as const;

const rowId = (key: FlagKey) => `flag-${key}`;

const sectionId = (plugin: string, group: Setting.GroupName) => `${plugin}\u0000${group}`;

const descriptorOf = (key: FlagKey) => flagEntries.find(([other]) => other === key)?.[1];

const clearOfHeader = "**:scroll-mt-[calc(var(--configure-head)+0.5rem)]";

export function ConfigurePanel() {
	const { flags, group, setGroup, scope, setScope, plugin, setPlugin, setSectionOpen } =
		useWorkspace();

	const setKeys = new Set(flags.map((flag) => flag.key));
	const countOf = (keys: ReadonlyArray<FlagKey>) => keys.filter((key) => setKeys.has(key)).length;
	const coreKeys = coreEntries.map(([key]) => key);
	const countByScope = {
		[SettingsScope.Core]: countOf(coreKeys),
		[SettingsScope.Plugins]: countOf(runnerPlugins.flatMap((entry) => entry.flags)),
	} as const satisfies Record<SettingsScope, number>;

	const activeGroup = groups.find((entry) => entry.group === group) ?? groups[0];
	const activePlugin = runnerPlugins.find((entry) => entry.id === plugin) ?? runnerPlugins[0];

	const rootRef = useRef<HTMLDivElement>(null);

	/**
	 * Opens a tab at its first flag. The header stays put while the region
	 * scrolls, so without this the new tab opened at the old tab's scroll
	 * position, with its first flags behind the header.
	 */
	function showFromStart(select: () => void) {
		select();
		const root = rootRef.current;
		const region = root?.parentElement;
		if (!root || !region) return;
		// Where the header sits before it sticks: the panel's top, less the padding the header bleeds into.
		const start = root.offsetTop - Number.parseFloat(getComputedStyle(region).paddingTop);
		if (region.scrollTop > start) region.scrollTop = start;
	}

	/** Shows a flag's row, under its plugin or its core group, focuses its control, and marks it briefly. */
	function jumpTo(key: FlagKey) {
		const descriptor = descriptorOf(key);
		if (descriptor === undefined) return;
		const owner = runnerPlugins.find((entry) => entry.flags.includes(key));

		// Commits the new tab now, so the row exists when it is looked up.
		flushSync(() => {
			if (owner === undefined) {
				setScope(SettingsScope.Core);
				if (Setting.isGroup(descriptor.group)) setGroup(descriptor.group);
			} else {
				setScope(SettingsScope.Plugins);
				setPlugin(owner.id);
				setSectionOpen(sectionId(owner.id, descriptor.group), true);
			}
		});

		const row = document.getElementById(rowId(key));
		if (row === null) return;

		row.scrollIntoView({ block: "center" });
		// The element each control marks, never the first button: in a list
		// that is a chip's remove button, which Enter would then press.
		row.querySelector<HTMLElement>("[data-control] [data-jump-target]")?.focus({
			preventScroll: true,
		});
		if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
			row.animate(
				[
					{
						backgroundColor:
							"color-mix(in oklab, var(--terminal-accent) 16%, transparent)",
					},
					{ backgroundColor: "transparent" },
				],
				{ duration: 900, easing: "ease-out" },
			);
		}
	}

	return (
		<div
			ref={rootRef}
			className={"@container flex flex-col [--configure-head:calc(6.75rem+1px)]"}
		>
			{/*
			 * The tabs stay in view while the flags scroll. The scroll region pads
			 * its content, and a sticky element stops at the padding's inner edge,
			 * so the negative offset and matching padding close that gap. The
			 * height is fixed, the sum of its rows, because PluginDetails sticks
			 * right below it.
			 */}
			<div
				className={
					"sticky -top-4 z-10 -mx-4 -mt-4 flex h-(--configure-head) flex-col gap-4 bg-background px-4 pt-2 pb-1 lg:-top-6 lg:-mx-6 lg:-mt-6 lg:px-6"
				}
			>
				<nav
					aria-label={"Settings"}
					className={"flex items-center gap-5 border-b border-terminal-line"}
				>
					{scopes.map((entry) => {
						const { icon: Icon } = entry;
						const isCurrent = entry.scope === scope;
						const count = countByScope[entry.scope];

						return (
							<button
								key={entry.scope}
								type={"button"}
								aria-current={isCurrent ? "true" : undefined}
								className={cn(
									"-mb-px flex min-h-11 items-center gap-2 border-b-2 pb-2 font-mono text-xs font-semibold tracking-wider uppercase",
									// An outline set off from the button, so the underline and icon stay on the content edge.
									"rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-terminal-accent",
									isCurrent
										? "border-terminal-accent text-terminal-ink"
										: "border-transparent text-terminal-dim hover:text-terminal-accent",
								)}
								onClick={() => showFromStart(() => setScope(entry.scope))}
							>
								{/* The icon's drawing is centred on the capitals, as in SectionLabel. */}
								<span className={"flex items-baseline gap-2"}>
									<Icon
										aria-hidden
										className={cn(
											"size-[1.5cap] shrink-0 translate-y-[0.25cap]",
											isCurrent && "text-terminal-accent",
										)}
									/>
									{entry.title}
									{count === 0 ? null : (
										<span
											className={
												"text-[11px] font-normal tracking-normal text-terminal-dim normal-case"
											}
										>
											{`${String(count)} set`}
										</span>
									)}
								</span>
							</button>
						);
					})}
				</nav>

				{/*
				 * Scrolls sideways where the tabs do not fit, rather than wrapping,
				 * so the header keeps one height. The bleed to the canvas edges shows
				 * the last tab cut off rather than appearing to be the last one.
				 * Scrolling clips the row at its edges, so `pb-px` leaves room for
				 * a pressed tab, which moves down a pixel.
				 */}
				{scope === SettingsScope.Core ? (
					<nav
						aria-label={"Core groups"}
						className={"-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-px lg:-mx-6 lg:px-6"}
					>
						{groups.map((entry) => {
							const count = countOf(
								coreEntries.flatMap(([key, descriptor]) =>
									descriptor.group === entry.group ? key : [],
								),
							);

							return (
								<Tab
									key={entry.group}
									isCurrent={entry.group === activeGroup.group}
									label={`${entry.title}, ${changedText(count)}`}
									onSelect={() => showFromStart(() => setGroup(entry.group))}
								>
									<SetMark isOn={count > 0} />
									{entry.title}
								</Tab>
							);
						})}
					</nav>
				) : (
					<nav
						aria-label={"Plugins"}
						className={"-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-px lg:-mx-6 lg:px-6"}
					>
						{runnerPlugins.map((entry) => {
							const count = countOf(entry.flags);
							const experimental = entry.isExperimental ? ", experimental" : "";

							return (
								<Tab
									key={entry.id}
									isPlugin
									isCurrent={entry.id === activePlugin?.id}
									label={`${entry.id}, ${changedText(count)}${experimental}`}
									onSelect={() => showFromStart(() => setPlugin(entry.id))}
								>
									<SetMark isOn={count > 0} />
									{entry.id}
									{entry.isExperimental && <ExperimentalMark />}
								</Tab>
							);
						})}
					</nav>
				)}
			</div>

			{/*
			 * Everything below the header keeps clear of it when focus or a jump
			 * scrolls it into view, controls included, not only their rows.
			 */}
			{scope === SettingsScope.Core ? (
				<section className={cn("@container", clearOfHeader)}>
					{activeGroup.group === Setting.Group.Input && <ReaderLinks onJump={jumpTo} />}
					{coreEntries.flatMap(([key, descriptor]) =>
						descriptor.group === activeGroup.group ? (
							<FlagRow key={key} flagKey={key} />
						) : (
							[]
						),
					)}
				</section>
			) : activePlugin === undefined ? null : (
				<div
					className={cn(
						"grid items-start gap-4 pt-3 @min-[29rem]:grid-cols-[minmax(0,1fr)_clamp(165px,31%,280px)] @min-[43rem]:gap-7",
						clearOfHeader,
					)}
				>
					<PluginDetails plugin={activePlugin} onJump={jumpTo} />
					<section
						className={
							"@container -mt-3.5 min-w-0 @min-[29rem]:col-start-1 @min-[29rem]:row-start-1 @min-[29rem]:-mt-2.5"
						}
						aria-label={`${activePlugin.id} flags`}
					>
						{activePlugin.sections.map((section) => (
							<FlagSection
								key={section.group}
								experimentalKeys={activePlugin.experimentalFlags}
								group={section.group}
								keys={section.keys}
								plugin={activePlugin.id}
							/>
						))}
					</section>
				</div>
			)}
		</div>
	);
}

type FlagSectionProps = {
	plugin: string;
	group: Setting.GroupName;
	keys: ReadonlyArray<FlagKey>;
	experimentalKeys: ReadonlyArray<FlagKey>;
};

/** One of a plugin's groups. Collapsed, its rows stay mounted so a jump can find them. */
function FlagSection(props: FlagSectionProps) {
	const { plugin, group, keys, experimentalKeys } = props;

	const { flags, collapsed, setSectionOpen } = useWorkspace();
	const bodyId = useId();

	const id = sectionId(plugin, group);
	const isOpen = !collapsed.has(id);
	const count = keys.filter((key) => flags.some((flag) => flag.key === key)).length;

	return (
		<div className={"lg:not-first:mt-2"}>
			<SectionToggle
				controls={bodyId}
				count={count}
				isOpen={isOpen}
				onToggle={() => setSectionOpen(id, !isOpen)}
			>
				{group}
			</SectionToggle>
			<div
				className={
					// The line runs down from the chevron. A narrow canvas has no width to spare for it.
					"border-terminal-line *:last:border-b-0 @min-[32rem]:ml-1.5 @min-[32rem]:border-l @min-[32rem]:pl-3.5"
				}
				hidden={!isOpen}
				id={bodyId}
			>
				{keys.map((key) => (
					<FlagRow
						key={key}
						isOwnerShown={false}
						flagKey={key}
						isExperimental={experimentalKeys.includes(key)}
					/>
				))}
			</div>
		</div>
	);
}

type ReaderLinksProps = {
	onJump: (key: FlagKey) => void;
};

/** Points from Core to the manifest and lockfile readers, which each plugin lists first. */
function ReaderLinks(props: ReaderLinksProps) {
	const { onJump } = props;

	const { flags } = useWorkspace();
	const setKeys = new Set(flags.map((flag) => flag.key));

	return (
		<p
			className={
				"flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-terminal-line/40 py-2.5 font-mono text-xs text-terminal-dim"
			}
		>
			<span>Manifests and lockfiles, under each plugin:</span>
			{runnerPlugins.map((entry) => {
				const [first] = entry.flags;
				if (first === undefined) return null;
				const count = entry.flags.filter(
					(key) => setKeys.has(key) && descriptorOf(key)?.group === Setting.Group.Input,
				).length;

				return (
					<button
						key={entry.id}
						type={"button"}
						aria-label={`${entry.id}, ${changedText(count)}`}
						className={
							"flex min-h-6.5 items-center gap-1.5 underline decoration-terminal-line underline-offset-3 " +
							"hover:text-terminal-accent focus-visible:text-terminal-accent"
						}
						onClick={() => onJump(first)}
					>
						<SetMark isOn={count > 0} />
						{entry.id}
					</button>
				);
			})}
		</p>
	);
}

const changedText = (count: number) => (count === 0 ? "all defaults" : `${String(count)} changed`);

type TabProps = {
	isCurrent: boolean;
	isPlugin?: boolean;
	/** Read in place of the tab's text, so it names the count the square only shows. */
	label: string;
	onSelect: () => void;
	children: ReactNode;
};

function Tab(props: TabProps) {
	const { isCurrent, label, isPlugin = false, onSelect, children } = props;

	return (
		<button
			type={"button"}
			aria-current={isCurrent ? "true" : undefined}
			aria-label={label}
			className={cn(
				"flex min-h-9 shrink-0 items-center gap-2 rounded border px-3 py-1.5 font-mono text-xs whitespace-nowrap",
				// The ring is inset because the row scrolls sideways and clips anything outside a tab.
				"transition-colors duration-200 ease-fluid focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none focus-visible:ring-inset active:translate-y-px",
				isPlugin ? "px-3.5 tracking-wide" : "tracking-widest uppercase",
				isCurrent
					? "border-terminal-accent text-terminal-accent"
					: "border-terminal-line text-terminal-dim hover:border-terminal-dim hover:text-terminal-ink",
			)}
			title={label}
			onClick={onSelect}
		>
			{children}
		</button>
	);
}

type SetMarkProps = {
	isOn: boolean;
};

/** A square that glows while anything under its tab differs from the default. */
function SetMark(props: SetMarkProps) {
	const { isOn } = props;

	return (
		<span
			aria-hidden
			className={cn(
				"size-[7px] shrink-0 rounded-[1px] border",
				isOn
					? "border-terminal-accent bg-terminal-accent shadow-[0_0_6px_color-mix(in_srgb,var(--terminal-accent)_55%,transparent)]"
					: "border-terminal-dim/65",
			)}
		/>
	);
}

type RowProps = {
	flagKey: FlagKey;
	isExperimental?: boolean;
	isOwnerShown?: boolean;
};

function FlagRow(props: RowProps) {
	const { flagKey, isExperimental = false, isOwnerShown = true } = props;

	const { form, values, attach } = useWorkspace();

	const control = descriptorOf(flagKey);
	if (control === undefined) return null;

	const descriptor = flagForBuild(control);
	const isDisabled = !isEnabled(descriptor, values);
	const Control = controlByFlag[flagKey] ?? FlagControl;

	return (
		<form.Field name={flagKey}>
			{(field) => (
				<ControlRow
					descriptor={descriptor}
					id={rowId(flagKey)}
					isDisabled={isDisabled}
					isExperimental={isExperimental}
					isOwnerShown={isOwnerShown}
				>
					<Control
						descriptor={descriptor}
						isDisabled={isDisabled}
						value={field.state.value}
						onAttach={attach}
						onChange={(value) => field.handleChange(value)}
					/>
				</ControlRow>
			)}
		</form.Field>
	);
}
