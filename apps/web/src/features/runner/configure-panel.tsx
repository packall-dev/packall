/**
 * The flags, one group at a time.
 *
 * Twenty-eight flags stacked is a page nobody reads to the end of; twenty-eight
 * flags behind five collapsed headings is a page where you have to know the
 * name before you can find it. A category bar is neither: every group is named
 * and one click away, and the group you are in is entirely visible with nothing
 * to expand.
 *
 * The groups and their order are the CLI's — `--help` prints them in this
 * sequence — and the controls come from the same descriptors, so a flag added
 * there appears here without anything in this file changing.
 *
 * A dot on a category means that group has something set. That is the part a
 * summary in the rail cannot do: the rail says *what* is set, and this says
 * *where* to go and change it.
 */

import { SlidersHorizontal } from "lucide-react";

import { FlagGroup } from "@packall/cli";
import type { FlagDescriptor } from "@packall/cli";
import { SectionLabel } from "./chrome";
import type { FlagKey } from "./command";
import { flagEntries, isEnabled } from "./command";
import { ControlRow, FlagControl } from "./controls";
import { FileControl } from "./file-control";
import { useWorkspace } from "./workspace";

const groups = [
	{ group: FlagGroup.Input, title: "Input" },
	{ group: FlagGroup.Selection, title: "Selection" },
	{ group: FlagGroup.Output, title: "Output" },
	{ group: FlagGroup.Registry, title: "Registry" },
	{ group: FlagGroup.Other, title: "Other" },
] as const;

/** The modes `--lockfile` accepts, alongside a path. */
const LOCKFILE_MODES = ["detect", "off", "npm", "pnpm", "bun"] as const;

export function ConfigurePanel() {
	const { form, values, flags, group, setGroup, attach } = useWorkspace();

	const setKeys = new Set(flags.map((flag) => flag.key));
	const active = groups.find((entry) => entry.group === group) ?? groups[0];
	const shown = flagEntries.filter(([, descriptor]) => descriptor.group === active.group);

	return (
		<div className={"flex flex-col gap-6"}>
			{/*
			 * Scrolls sideways below the width that fits five of them, which is
			 * a phone. `-mx-4 px-4` lets the row bleed to the edges of the
			 * canvas so the last category is visibly cut off rather than
			 * appearing to be the last one.
			 */}
			<nav
				aria-label={"Flag groups"}
				className={"-mx-4 flex gap-1 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:px-0"}
			>
				{groups.map((entry) => {
					const isCurrent = entry.group === active.group;
					const hasSet = flagEntries.some(
						([key, descriptor]) => descriptor.group === entry.group && setKeys.has(key),
					);

					return (
						<button
							key={entry.group}
							aria-current={isCurrent ? "true" : undefined}
							className={`flex shrink-0 items-center gap-2 rounded border px-3 py-2 font-mono text-xs tracking-widest uppercase transition-all duration-700 ease-fluid focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none active:translate-y-px ${
								isCurrent
									? "border-terminal-accent text-terminal-accent"
									: "border-terminal-line text-terminal-dim hover:border-terminal-dim hover:text-terminal-ink"
							}`}
							type={"button"}
							onClick={() => setGroup(entry.group)}
						>
							<span
								aria-hidden
								className={`size-1.5 ${hasSet ? "bg-terminal-accent" : "bg-terminal-line"}`}
							/>
							{entry.title}
						</button>
					);
				})}
			</nav>

			<section>
				<SectionLabel icon={SlidersHorizontal}>{active.title}</SectionLabel>

				<div className={"mt-3"}>
					{shown.map(([key, descriptor]) => {
						const isDisabled = !isEnabled(descriptor, values);

						return (
							<form.Field key={key} name={key}>
								{(field) => (
									<ControlRow descriptor={descriptor} isDisabled={isDisabled}>
										{takesFile(key, descriptor) ? (
											<FileControl
												isDisabled={isDisabled}
												modes={
													key === "lockfile" ? LOCKFILE_MODES : undefined
												}
												value={
													typeof field.state.value === "string"
														? field.state.value
														: undefined
												}
												onChange={(value, file) => {
													field.handleChange(value);
													attach(file);
												}}
											/>
										) : (
											<FlagControl
												descriptor={descriptor}
												isDisabled={isDisabled}
												value={field.state.value}
												onChange={(value) => field.handleChange(value)}
											/>
										)}
									</ControlRow>
								)}
							</form.Field>
						);
					})}
				</div>
			</section>
		</div>
	);
}

/** `--file` and `--npmrc` take a path; `--lockfile` takes a mode *or* a path. */
const takesFile = (key: FlagKey, descriptor: FlagDescriptor): boolean =>
	descriptor.type._tag === "File" || key === "lockfile";
