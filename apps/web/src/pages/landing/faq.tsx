import { ChevronDown } from "lucide-react";

import { Container } from "@/design/container";
import { questions } from "./questions";

/**
 * The list in its band on the page.
 *
 * Narrower than the measure the rest of the page uses: a question and its
 * answer are prose, and prose set to the full width of a card grid is prose
 * nobody finishes.
 */
export function FaqSection() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<div className={"mx-auto max-w-3xl"}>
					<h2
						className={
							"text-3xl font-semibold tracking-tight text-balance text-terminal-ink"
						}
					>
						Questions
					</h2>
					<div className={"mt-8"}>
						<Faq />
					</div>
				</div>
			</Container>
		</section>
	);
}

function Faq() {
	// `details` rather than a hand-rolled accordion, so the answers read with
	// JavaScript off. Only the first starts open.
	return (
		<div className={"divide-y divide-terminal-line border-y border-terminal-line"}>
			{questions.map((entry, index) => (
				<details key={entry.question} className={"group"} open={index === 0}>
					<summary
						className={
							"flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-base font-semibold text-terminal-ink transition-colors duration-300 ease-fluid outline-none hover:text-terminal-accent focus-visible:ring-2 focus-visible:ring-terminal-accent [&::-webkit-details-marker]:hidden"
						}
					>
						{entry.question}
						<ChevronDown
							aria-hidden
							className={
								"size-4 shrink-0 text-terminal-dim transition-transform duration-300 ease-fluid group-open:rotate-180"
							}
						/>
					</summary>
					<p className={"pb-4 text-base text-pretty text-terminal-dim"}>{entry.answer}</p>
				</details>
			))}
		</div>
	);
}
