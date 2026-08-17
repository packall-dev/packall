/**
 * The evidence, beside the claim it supports.
 *
 * The platform claim twice — every platform, then pinned to one — because the
 * saving is the difference between two runs and a reader who cannot see both is
 * being asked to take the subtraction on trust.
 */

import { Container } from "./container";
import { Reveal } from "./reveal";
import { everyPlatform, onePlatform, project } from "./runs";
import { Transcript } from "./transcript";

export function Proof() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<div className={"grid gap-12 lg:grid-cols-[1fr_1.2fr] lg:items-center"}>
					<div className={"max-w-[680px]"}>
						<h2
							className={
								"text-3xl font-semibold tracking-tight text-balance text-terminal-ink"
							}
						>
							The proof is what it printed
						</h2>
						<p className={"mt-6 text-base text-pretty text-terminal-dim"}>
							Every terminal block on this page is a real run, pasted as it came back.
							Here is the platform claim, twice.
						</p>
					</div>

					<Reveal isFar className={"flex min-w-0 flex-col gap-3"}>
						<Transcript caption={"every platform"} run={everyPlatform} />
						<Transcript caption={"--platform linux"} run={onePlatform} />
					</Reveal>
				</div>

				<Reveal isFar className={"mt-12"}>
					<div className={"mx-auto max-w-3xl"}>
						<p className={"mb-3 text-base text-terminal-dim"}>
							And a whole project, pinned to its lockfile:
						</p>
						<Transcript run={project} />
					</div>
				</Reveal>
			</Container>
		</section>
	);
}
