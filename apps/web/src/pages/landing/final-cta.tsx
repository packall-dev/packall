/**
 * The closing action, identical to the first.
 *
 * Same words and same destination as the hero's, deliberately: somebody who
 * scrolled the whole page is answering the same question they were asked at the
 * top, and a second, different action would be a second decision.
 */

import { Link } from "@tanstack/react-router";

import { Container } from "./container";

export function FinalCta() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<div className={"flex flex-col items-center text-center"}>
					<h2
						className={
							"heading-gradient max-w-[680px] text-4xl font-bold tracking-tight text-balance md:text-5xl"
						}
					>
						Carry npm packages
						<br className={"hidden md:block"} /> across an air gap
					</h2>

					<Link
						className={
							"mt-8 rounded-lg bg-terminal-accent px-3 py-2 text-base font-semibold text-primary-foreground transition-all duration-700 ease-fluid hover:opacity-90 focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:ring-offset-2 focus-visible:ring-offset-terminal-surface focus-visible:outline-none active:translate-y-px"
						}
						to={"/run"}
					>
						Run it in your browser
					</Link>

					<p className={"mt-6 font-mono text-sm text-terminal-dim"}>
						<span className={"text-terminal-accent select-none"}>{"$ "}</span>
						npm i -g @packall/cli
					</p>
				</div>
			</Container>
		</section>
	);
}
