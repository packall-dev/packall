import { Link, useRouter, useRouterState } from "@tanstack/react-router";

import { useState } from "react";
import type { PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Container } from "@/design/container";
import { MarketingLayout } from "@/layouts/marketing";
import { exactPath } from "@/lib/router/active-options";

export const NOT_FOUND_TITLE = `Page not found | ${appConfig.name}`;

const linkClassName =
	"rounded underline underline-offset-4 hover:text-terminal-accent focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none";

export function NotFoundPage() {
	const router = useRouter();
	// The router's location changes as soon as a link is followed, while this page is
	// still showing, so a new path is taken only once the navigation settles.
	const [pathname, setPathname] = useState(() => router.state.location.pathname);
	const settledPathname = useRouterState({
		select: (state) => (state.status === "idle" ? state.location.pathname : undefined),
	});
	if (settledPathname !== undefined && settledPathname !== pathname) {
		setPathname(settledPathname);
	}

	return (
		<MarketingLayout>
			<main className={"flex-1 pt-32 pb-24"} id={"content"}>
				<Container>
					<div className={"flex flex-col items-center text-center"}>
						<p
							className={
								"rounded-full border border-terminal-line px-3 py-1 font-mono text-xs text-terminal-dim"
							}
						>
							404, page not found
						</p>
						<h1
							className={
								"heading-gradient mt-6 max-w-[680px] text-4xl font-bold tracking-tight text-balance md:text-6xl"
							}
						>
							Not in this bundle
						</h1>

						<div
							className={
								"mt-12 w-full max-w-xl rounded border border-terminal-line bg-terminal-screen p-4 text-left font-mono text-sm/relaxed text-terminal-ink"
							}
						>
							<Prompt>
								cd <span className={"break-all"}>{pathname}</span>
							</Prompt>
							<p>cd: no such page</p>
							<Prompt>ls</Prompt>
							<ul className={"mt-1 space-y-1"}>
								<li>
									<Link
										activeOptions={exactPath}
										className={linkClassName}
										to={"/"}
									>
										home
									</Link>
								</li>
								<li>
									<Link
										activeOptions={exactPath}
										className={linkClassName}
										params={{ _splat: "" }}
										to={"/docs/$"}
									>
										docs
									</Link>
								</li>
								<li>
									<Link
										activeOptions={exactPath}
										className={linkClassName}
										to={"/run"}
									>
										run it in your browser
									</Link>
								</li>
							</ul>
						</div>
					</div>
				</Container>
			</main>
		</MarketingLayout>
	);
}

function Prompt(props: PropsWithChildren) {
	const { children } = props;

	return (
		<p>
			<span aria-hidden className={"text-terminal-accent select-none"}>
				{"$ "}
			</span>
			{children}
		</p>
	);
}
