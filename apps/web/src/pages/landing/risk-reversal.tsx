import { Code } from "@/design/code";
import { Container } from "@/design/container";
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
						MIT licensed. No account, no paid tier, and the CLI sends no telemetry.{" "}
						<Code>--dry-run</Code> shows you what a command would fetch without fetching
						it.
					</p>
				</Reveal>
			</Container>
		</section>
	);
}
