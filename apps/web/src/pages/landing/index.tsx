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

// What another marketing page is built from, so it wears the same frame.
export { Code } from "./code";
export { Container } from "./container";
export { Footer } from "./footer";
export { IslandNav } from "./island-nav";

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
