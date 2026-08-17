/**
 * The three commands, in the order somebody would type them.
 *
 * A step is a command and a sentence. The heading carries the fact that only
 * the middle one touches the network, rather than introducing the list.
 */

import { Container } from "./container";
import { Reveal } from "./reveal";

const stages = [
	{
		command: "packall react-dom@19.2.8 --dry-run",
		title: "Look first",
		description: "Reports the whole tree without fetching a byte.",
	},
	{
		command: "packall react-dom@19.2.8 --out ./bundles",
		title: "Bundle it",
		description: "Downloaded once, checksum verified, packed with a manifest.",
	},
	{
		command: "tar -xzf react-dom@19.2.8.tgz -C ./bundle",
		title: "Carry it over",
		description: "Unpack and upload into Artifactory, Nexus, Verdaccio or any npm registry.",
	},
] as const;

export function HowItWorks() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<h2
					className={
						"max-w-[680px] text-3xl font-semibold tracking-tight text-balance text-terminal-ink"
					}
				>
					Three commands. Only the middle one touches the network.
				</h2>

				<ol className={"mt-12 grid gap-6 lg:grid-cols-3"}>
					{stages.map((stage, index) => (
						<li key={stage.title} className={"min-w-0"}>
							<Reveal isFar className={"h-full"} delayMs={index * 100}>
								<div
									className={"h-full rounded-2xl border border-terminal-line p-3"}
								>
									{/*
									 * Wraps, where a transcript scrolls. Two of
									 * these commands are wider than a third of
									 * the measure, and they are single lines
									 * meant to be read rather than output whose
									 * columns line up. Radius is the outer 16
									 * less the 12 of padding, per the nesting
									 * rule.
									 */}
									<pre
										className={
											"rounded bg-terminal-screen p-3 text-xs whitespace-pre-wrap text-terminal-ink"
										}
									>
										<code>
											<span className={"text-terminal-accent select-none"}>
												{"$ "}
											</span>
											{stage.command}
										</code>
									</pre>
									<h3
										className={"mt-4 text-base font-semibold text-terminal-ink"}
									>
										<span className={"font-mono text-terminal-accent"}>
											{`0${String(index + 1)} `}
										</span>
										{stage.title}
									</h3>
									<p className={"mt-2 text-base text-pretty text-terminal-dim"}>
										{stage.description}
									</p>
								</div>
							</Reveal>
						</li>
					))}
				</ol>
			</Container>
		</section>
	);
}
