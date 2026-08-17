/**
 * What somebody is committing to by trying it, which is nothing.
 *
 * Directly before the closing action, because an objection answered after the
 * button has been passed is an objection answered too late.
 */

import { Code } from "./code";
import { Container } from "./container";
import { Reveal } from "./reveal";

export function RiskReversal() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<Reveal isFar className={"mx-auto max-w-3xl text-center"}>
					<h2
						className={
							"text-3xl font-semibold tracking-tight text-balance text-terminal-ink"
						}
					>
						Nothing to commit to
					</h2>
					<p
						className={
							"mx-auto mt-6 max-w-[680px] text-base text-pretty text-terminal-dim"
						}
					>
						MIT licensed. No account, no telemetry, no paid tier. <Code>--dry-run</Code>{" "}
						shows you what a command would fetch without fetching it.
					</p>
				</Reveal>
			</Container>
		</section>
	);
}
