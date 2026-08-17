/**
 * What lands on the other side — outcomes rather than features.
 *
 * Each card is a bold line and a sentence, which is the shortest thing that
 * still makes the claim. The detail is in `/docs`, where somebody who wants it
 * is already looking.
 */

import { Boxes, Cpu, FileCode2, KeyRound, ShieldCheck } from "lucide-react";

import { Container } from "./container";
import { Reveal } from "./reveal";

const benefits = [
	{
		icon: Boxes,
		title: "The whole tree",
		description: "react-dom is one name and three tarballs. You get all three.",
	},
	{
		icon: ShieldCheck,
		title: "Nothing lands unverified",
		description: "A checksum mismatch discards the download and stops the run.",
	},
	{
		icon: FileCode2,
		title: "Nothing to rewrite",
		description: "Packages sit in the layout every registry already serves.",
	},
	{
		icon: Cpu,
		title: "Only your platforms",
		description: "esbuild is 27 packages. Seventeen are binaries for machines you do not have.",
	},
	{
		icon: KeyRound,
		title: "Your registry, your credentials",
		description: "Scoped registries and tokens come from your .npmrc.",
	},
] as const;

export function Benefits() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<h2
					className={
						"max-w-[680px] text-3xl font-semibold tracking-tight text-balance text-terminal-ink"
					}
				>
					What lands on the other side
				</h2>

				<div className={"mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3"}>
					{benefits.map((benefit, index) => (
						<Reveal
							key={benefit.title}
							isFar
							className={"h-full"}
							delayMs={index * 100}
						>
							<div
								className={
									"h-full rounded-2xl border border-terminal-line p-6 transition-all duration-700 ease-fluid hover:border-terminal-dim"
								}
							>
								<benefit.icon
									aria-hidden
									className={"size-6 text-terminal-accent"}
								/>
								<h3 className={"mt-4 text-base font-semibold text-terminal-ink"}>
									{benefit.title}
								</h3>
								<p className={"mt-2 text-base text-pretty text-terminal-dim"}>
									{benefit.description}
								</p>
							</div>
						</Reveal>
					))}
				</div>
			</Container>
		</section>
	);
}
