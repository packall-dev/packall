/**
 * The problem beside the solution, in that order and in one glance.
 *
 * Two cards rather than two sections, because the comparison is the point and a
 * comparison somebody has to scroll between is not one.
 */

import { Code } from "./code";
import { Container } from "./container";
import { Reveal } from "./reveal";

export function ProblemAndSolution() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<Reveal isFar className={"mx-auto grid max-w-3xl gap-6 md:grid-cols-2"}>
					<div className={"rounded-2xl border border-terminal-line p-6"}>
						<h2 className={"text-xl font-semibold text-terminal-ink"}>By hand</h2>
						<p className={"mt-3 text-base text-pretty text-terminal-dim"}>
							<Code>npm pack</Code> gives you one package. The rest is walking the
							graph yourself, and verifying none of it.
						</p>
					</div>
					<div className={"rounded-2xl border border-terminal-accent p-6"}>
						<h2 className={"text-xl font-semibold text-terminal-ink"}>With packall</h2>
						<p className={"mt-3 text-base text-pretty text-terminal-dim"}>
							It walks the graph, checks every tarball against what the registry
							published, and writes a manifest naming every version.
						</p>
					</div>
				</Reveal>
			</Container>
		</section>
	);
}
