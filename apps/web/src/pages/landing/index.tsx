/**
 * The landing page.
 *
 * Built to `landing-page-design`: layout type A, the full above the fold set
 * with a single call to action, the problem and solution pair, outcome led
 * benefits, the tagline reveal, proof beside the claim it supports, a question
 * list, risk reversal, and a closing action identical to the first. The
 * navigation is the floating island that system specifies, with the hamburger
 * morph, the glass overlay and the staggered arrival.
 *
 * It won a comparison against a composition following `REDESIGN_PLAN.md`'s
 * narrative instead — both were built and looked at side by side rather than
 * argued about, which is why the plan's landing section reads differently to
 * this file.
 *
 * **The copy is short on purpose.** The first draft said everything the docs
 * say, and nobody reads a landing page twice. Every block here is the shortest
 * thing that still makes the claim: a card is a bold line and a sentence, a step
 * is a command and a sentence, a section heading carries the fact rather than
 * introducing it. The detail did not go anywhere — it is in `/docs`, where
 * somebody who wants it is already looking.
 *
 * Three deliberate departures from the design system, each one a decision that
 * was taken rather than an omission:
 *
 * 1. **Typeface and icons stay.** The system names Geist and Phosphor. This
 *    site's monospace is its identity and the brand mark is drawn at lucide's
 *    stroke weight, so swapping either would cost more than it bought.
 * 2. **The hero gradient is built from tokens.** The system names a fixed pair
 *    of greys; the palette here is a blue grey at hue 260 that inverts with the
 *    theme, and `--terminal-ink` to `--terminal-dim` already means exactly what
 *    that pair means. Same for the nav overlay, which is `terminal-surface` at
 *    80% rather than black or white at 80%.
 * 3. **No testimonials.** The system asks for social proof and forbids invented
 *    names and brands in the same breath. There are none to quote, so the proof
 *    is what the tool actually printed — recorded output from real runs, in
 *    `runs.ts`, none of it trimmed to look better.
 *
 * **There is no live terminal here.** `/run` is the live one. A second one on
 * `/` would cost `just-bash`'s 1.2 MB — measured at 1,249,797 bytes — on the
 * page most likely to be somebody's first, and it would take the page over,
 * since a working shell is the only thing anybody looks at once one is on
 * screen. Recorded output costs nothing and makes the case the runner then
 * proves.
 */

import { Benefits } from "./benefits";
import { FaqSection } from "./faq";
import { FinalCta } from "./final-cta";
import { Footer } from "./footer";
import { Hero } from "./hero";
import { HowItWorks } from "./how-it-works";
import { IslandNav } from "./island-nav";
import { ProblemAndSolution } from "./problem-and-solution";
import { Proof } from "./proof";
import { RiskReversal } from "./risk-reversal";
import { TaglineSection } from "./tagline-section";

export function LandingPage() {
	return (
		<>
			{/*
			 * The reveal class hides its section until the observer says
			 * otherwise, so a page without JavaScript would be a blank one.
			 */}
			<noscript>
				<style>{".reveal { opacity: 1; translate: none; filter: none; }"}</style>
			</noscript>

			<IslandNav />

			<main className={"flex-1"} id={"content"}>
				<Hero />
				<ProblemAndSolution />
				<Benefits />
				<TaglineSection />
				<HowItWorks />
				<Proof />
				<FaqSection />
				<RiskReversal />
				<FinalCta />
			</main>

			<Footer />
		</>
	);
}
