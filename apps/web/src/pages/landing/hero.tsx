/**
 * Above the fold: the claim, the one action, the figures, and the output.
 *
 * The proof signal sits up here rather than down with the rest of the evidence
 * because the figures are the shortest form the argument has — three numbers
 * somebody can check against the transcript directly underneath them.
 */

import { Link } from "@tanstack/react-router";

import { Code } from "./code";
import { closure } from "./runs";
import { Transcript } from "./transcript";

/** Real figures from the recorded runs. Nothing here is rounded. */
const proofPoints = [
	{ figure: "3", label: "packages in react-dom" },
	{ figure: "80", label: "packages from one package.json" },
	{ figure: "27 to 10", label: "esbuild, pinned to Linux" },
] as const;

export function Hero() {
	return (
		<section className={"px-6 pt-24 pb-24 md:pt-32"}>
			<div className={"mx-auto flex w-full max-w-5xl flex-col items-center text-center"}>
				<p
					className={
						"rounded-full border border-terminal-line px-3 py-1 font-mono text-xs text-terminal-dim"
					}
				>
					npm, behind a firewall
				</p>

				{/*
				 * Broken after "packages" rather than wherever the measure runs
				 * out: the sentence is a thing and a destination, and that is
				 * where the thought turns.
				 */}
				<h1
					className={
						"heading-gradient mt-6 max-w-[680px] text-4xl font-bold tracking-tight text-balance md:text-6xl"
					}
				>
					Carry npm packages
					<br className={"hidden md:block"} /> across an air gap
				</h1>

				<p className={"mt-6 max-w-[680px] text-lg text-pretty text-terminal-dim"}>
					One command. Every dependency it needs, checksum verified, in tarballs any
					registry can import.
				</p>

				<Link
					className={
						"mt-8 rounded-lg bg-terminal-accent px-3 py-2 text-base font-semibold text-primary-foreground transition-all duration-700 ease-fluid hover:opacity-90 focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:ring-offset-2 focus-visible:ring-offset-terminal-surface focus-visible:outline-none active:translate-y-px"
					}
					to={"/run"}
				>
					Run it in your browser
				</Link>

				<p className={"mt-3 text-sm text-terminal-dim"}>
					MIT licensed. No account. <Code>--dry-run</Code> fetches nothing.
				</p>

				{/* The proof signal, above the fold and made of real figures. */}
				<dl
					className={
						"mt-12 grid w-full gap-6 border-y border-terminal-line py-6 sm:grid-cols-3"
					}
				>
					{proofPoints.map((point) => (
						<div key={point.figure}>
							<dt className={"font-mono text-2xl font-semibold text-terminal-accent"}>
								{point.figure}
							</dt>
							<dd className={"mt-1 text-sm text-pretty text-terminal-dim"}>
								{point.label}
							</dd>
						</div>
					))}
				</dl>

				{/* The hero visual: what the first command actually prints. */}
				<div className={"mt-12 w-full max-w-3xl text-left"}>
					<Transcript run={closure} />
				</div>
			</div>
		</section>
	);
}
