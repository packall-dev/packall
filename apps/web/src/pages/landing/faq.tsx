/**
 * The question list, as a set of disclosures.
 *
 * `details` and `summary` rather than a pair of divs and a piece of state: the
 * element already has the open and closed behaviour, the keyboard handling and
 * the semantics a screen reader announces, and every one of those is something
 * a hand-rolled accordion has to remember. It also works with JavaScript off,
 * which matters for the part of the page an answer engine reads.
 *
 * Open by default is deliberate on the first question only. An objection nobody
 * expands is an objection that was not handled.
 */

import { ChevronDown } from "lucide-react";

import { Container } from "./container";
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

export function Faq() {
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
