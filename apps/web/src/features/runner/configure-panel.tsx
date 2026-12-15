import { SlidersHorizontal } from "lucide-react";

import { FlagGroup } from "@packall/host/cli";
import { SectionLabel } from "./chrome";
import { appliesIn, flagEntries, flagForBuild, isEnabled } from "./command";
import { ControlRow, FlagControl } from "./controls";
import { controlByFlag } from "./flag-controls";
import { useWorkspace } from "./workspace";

// In the order `--help` prints them.
const groups = [
	{ group: FlagGroup.Input, title: "Input" },
	{ group: FlagGroup.Selection, title: "Selection" },
	{ group: FlagGroup.Output, title: "Output" },
	{ group: FlagGroup.Registry, title: "Registry" },
	{ group: FlagGroup.Other, title: "Other" },
] as const;

export function ConfigurePanel() {
	const { form, values, flags, ecosystems, group, setGroup, attach } = useWorkspace();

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
					{shown.map(([key, control]) => {
						const descriptor = flagForBuild(control, values.ecosystem);
						const isDisabled = !isEnabled(descriptor, values);
						const Control = controlByFlag[key] ?? FlagControl;

						return (
							<form.Field key={key} name={key}>
								{(field) => (
									<ControlRow
										descriptor={descriptor}
										isDisabled={isDisabled}
										isInactive={!appliesIn(descriptor, ecosystems)}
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
					})}
				</div>
			</section>
		</div>
	);
}
