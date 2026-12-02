import type { PropsWithChildren, ReactNode } from "react";

import { Container } from "./container";

type ProsePageProps = PropsWithChildren<{
	title: string;
	lead: ReactNode;
}>;

/** A page of prose under the marketing navigation, such as Privacy or About. */
export function ProsePage(props: ProsePageProps) {
	const { title, lead, children } = props;

	return (
		<main className={"flex-1 pt-32 pb-24"} id={"content"}>
			<Container>
				<div className={"mx-auto max-w-3xl"}>
					<h1
						className={
							"text-4xl font-bold tracking-tight text-balance text-terminal-ink"
						}
					>
						{title}
					</h1>
					<p className={"mt-6 text-base text-pretty text-terminal-dim"}>{lead}</p>
					{children}
				</div>
			</Container>
		</main>
	);
}

export function ProseSection(props: PropsWithChildren<{ title: string }>) {
	const { title, children } = props;

	return (
		<section className={"mt-12"}>
			<h2 className={"text-2xl font-semibold tracking-tight text-balance text-terminal-ink"}>
				{title}
			</h2>
			<div className={"mt-4 space-y-4 text-base text-pretty text-terminal-dim"}>
				{children}
			</div>
		</section>
	);
}

export function ProseStrong(props: PropsWithChildren) {
	const { children } = props;

	return <strong className={"font-semibold text-terminal-ink"}>{children}</strong>;
}

/** A link that leaves the site, opened in a new tab. */
export function ExternalLink(props: PropsWithChildren<{ href: string }>) {
	const { href, children } = props;

	return (
		<a className={"underline"} href={href} rel={"noreferrer"} target={"_blank"}>
			{children}
		</a>
	);
}
