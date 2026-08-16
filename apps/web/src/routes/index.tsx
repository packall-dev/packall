/**
 * The landing page.
 *
 * A conventional one — hero, features, how it works, a closing call to action —
 * arranged the way anybody arriving from a search result expects to find it.
 * What is not conventional is the evidence: the terminal blocks are real output
 * from real runs rather than mocked-up screenshots, captured by running the
 * command and pasting what came back. See `features/landing/runs.ts`.
 *
 * **There is no live terminal here, which is the decision step 9 was holding
 * open.** `/run` is the live one. A second live one on `/` would cost
 * `just-bash`'s 1.2 MB — measured at 1,249,797 bytes, in a chunk that today is
 * loaded by neither page, because the shell is imported when a session boots
 * rather than when a route does — and it would take the page over, since a
 * working shell is the only thing anybody looks at once one is on screen.
 * Recorded output costs nothing and makes the case the runner then proves.
 *
 * What this replaced: all twenty-eight flag descriptors, rendered as a table.
 * That was scaffolding proving the browser could read the CLI's surface, and it
 * put a reference nobody asked for in front of the people least likely to want
 * one. The reference lives at `/docs/reference/cli`, generated from that same
 * data.
 */

import { createFileRoute, Link } from "@tanstack/react-router";
import { HomeLayout } from "fumadocs-ui/layouts/home";
import { Boxes, Cpu, FileCode2, Lock, ShieldCheck, Terminal } from "lucide-react";

import type { PropsWithChildren, ReactNode } from "react";

import { Logo } from "@/design/logo";
import { runs, Transcript } from "@/features/landing";
import { baseOptions } from "@/lib/layout-options";

export const Route = createFileRoute("/")({
	component: Home,
});

const features = [
	{
		icon: Boxes,
		title: "The complete closure",
		description:
			"Not one package — every package it needs, transitively. react-dom is one name and three tarballs, and the difference is the whole job.",
	},
	{
		icon: ShieldCheck,
		title: "Verified, not assumed",
		description:
			"Every tarball is checked against the integrity string the registry advertised. A mismatch fails the run rather than warning about it.",
	},
	{
		icon: FileCode2,
		title: "Import-ready output",
		description:
			"Packages sit in exactly the layout a registry serves them from, beside a manifest recording where each came from and why.",
	},
	{
		icon: Boxes,
		title: "Whole projects",
		description:
			"Point --file at a package.json, a lockfile or a list of approved names. A lockfile beside it pins the versions, and the run says which one it used.",
	},
	{
		icon: Cpu,
		title: "Only the platforms you need",
		description:
			"Prebuilt binaries gated on os and cpu are most of what a toolchain weighs. --platform leaves behind the ones you will never run.",
	},
	{
		icon: Lock,
		title: "Private registries",
		description:
			"Scoped registries and credentials come from your .npmrc, so the packages your firewall already trusts work the same way they do at a prompt.",
	},
] as const;

const steps = [
	{
		command: "packall react-dom@19.2.8 --dry-run",
		title: "Look first",
		description:
			"Resolution is cheap and downloads are not. A dry run reports the whole tree without fetching a byte, and ends by printing the command that reproduces it for real.",
	},
	{
		command: "packall react-dom@19.2.8 --out ./bundles",
		title: "Bundle it",
		description:
			"Every package is downloaded once, checked against its advertised checksum, and packed into tarballs with a manifest a security review can read.",
	},
	{
		command: "tar -xzf react-dom@19.2.8.tgz -C ./bundle",
		title: "Carry it over and import",
		description:
			"Unpack onto the restricted network and upload the tree into Artifactory, Nexus, Verdaccio or any npm registry. No paths need rewriting.",
	},
] as const;

/** Where somebody goes after this page. Splats, because every doc is `/docs/$`. */
const readNext = [
	{
		splat: "getting-started",
		title: "Getting started",
		description: "Bundle a package, look at what came out, import it.",
	},
	{
		splat: "guides/from-a-file",
		title: "Bundle a whole project",
		description: "Point it at a package.json, a lockfile, or a list of approved names.",
	},
	{
		splat: "reference/cli",
		title: "Every option",
		description: "All twenty-eight flags, grouped the way --help groups them.",
	},
	{
		splat: "api",
		title: "API reference",
		description: "Drive the engine from your own code.",
	},
] as const;

function Home() {
	return (
		<HomeLayout {...baseOptions()}>
			<Hero />
			<Features />
			<HowItWorks />
			<InTheBrowser />
			<ReadNext />
			<Footer />
		</HomeLayout>
	);
}

/**
 * `w-full` here is load-bearing rather than decorative, and it is the same line
 * of the flexbox spec that bit `/run`: an item with an `auto` cross-axis margin
 * does not stretch. This layout's `main` is a column flex container and
 * `mx-auto` is exactly that margin, so without a definite width every section
 * would size to its own content — and a transcript is wider than a paragraph.
 */
function Container(props: PropsWithChildren) {
	const { children } = props;

	return <div className={"mx-auto w-full max-w-5xl px-6"}>{children}</div>;
}

function Hero() {
	return (
		<section className={"border-b border-terminal-line py-20 md:py-28"}>
			<Container>
				<div className={"mx-auto max-w-2xl text-center"}>
					<p
						className={
							"inline-block rounded-full border border-terminal-line px-3 py-1 font-mono text-xs text-terminal-dim"
						}
					>
						npm, behind a firewall
					</p>
					<h1
						className={
							"mt-6 text-4xl font-bold tracking-tight text-balance text-terminal-ink md:text-5xl"
						}
					>
						Carry npm packages across an air gap
					</h1>
					<p className={"mt-5 text-lg/relaxed text-pretty text-terminal-dim"}>
						<Code>packall</Code> downloads a package and everything it depends on,
						verifies every checksum, and writes tarballs you can import into a registry
						on a network that cannot reach the internet.
					</p>

					<div className={"mt-8 flex flex-wrap justify-center gap-3"}>
						<Link
							className={
								"rounded bg-terminal-accent px-5 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
							}
							params={{ _splat: "getting-started" }}
							to={"/docs/$"}
						>
							Get started
						</Link>
						<Link
							className={
								"rounded border border-terminal-line px-5 py-2.5 text-sm font-medium text-terminal-ink hover:border-terminal-dim"
							}
							to={"/run"}
						>
							Try it in your browser
						</Link>
					</div>

					<p className={"mt-6 font-mono text-sm text-terminal-dim"}>
						<span className={"text-terminal-accent select-none"}>{"$ "}</span>
						npm i -g @packall/cli
					</p>
				</div>

				<div className={"mx-auto mt-14 max-w-3xl"}>
					<Transcript run={runs.closure} />
				</div>
			</Container>
		</section>
	);
}

function Features() {
	return (
		<section className={"border-b border-terminal-line py-20"}>
			<Container>
				<Heading
					title={"What it does"}
					subtitle={
						"npm pack gives you one package without its dependencies. Walking the tree by hand means finding every transitive version yourself, and verifying none of them."
					}
				/>
				<div className={"mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"}>
					{features.map((feature) => (
						<div
							key={feature.title}
							className={"rounded border border-terminal-line p-5"}
						>
							<feature.icon aria-hidden className={"size-5 text-terminal-accent"} />
							<h3 className={"mt-3 font-medium text-terminal-ink"}>
								{feature.title}
							</h3>
							<p className={"mt-2 text-sm/relaxed text-terminal-dim"}>
								{feature.description}
							</p>
						</div>
					))}
				</div>
			</Container>
		</section>
	);
}

function HowItWorks() {
	return (
		<section className={"border-b border-terminal-line py-20"}>
			<Container>
				<Heading
					title={"How it works"}
					subtitle={"Three commands, and only the middle one touches the network."}
				/>
				<ol className={"mt-12 grid gap-8 lg:grid-cols-3"}>
					{steps.map((step, index) => (
						<li key={step.title} className={"min-w-0"}>
							<span className={"font-mono text-sm text-terminal-accent"}>
								{`0${String(index + 1)}`}
							</span>
							<h3 className={"mt-2 font-medium text-terminal-ink"}>{step.title}</h3>
							<p className={"mt-2 text-sm/relaxed text-terminal-dim"}>
								{step.description}
							</p>
							{/*
							 * Wraps, where a transcript scrolls. Three columns of a
							 * 5xl container are ~300px each and two of these
							 * commands are wider than that, so left to scroll they
							 * end mid-flag behind a scrollbar nobody would think to
							 * drag. These are single lines meant to be *read* rather
							 * than output whose columns line up, so a second row
							 * costs nothing — which is not true of the transcripts,
							 * and is why this is here and not in `Transcript`.
							 */}
							<pre
								className={
									"mt-4 rounded border border-terminal-line bg-terminal-screen p-3 text-xs whitespace-pre-wrap text-terminal-ink"
								}
							>
								<code>
									<span className={"text-terminal-accent select-none"}>
										{"$ "}
									</span>
									{step.command}
								</code>
							</pre>
						</li>
					))}
				</ol>

				<div className={"mt-16 grid gap-6 lg:grid-cols-[1fr_1.2fr] lg:items-center"}>
					<div>
						<h3 className={"text-xl font-semibold text-terminal-ink"}>
							Leave behind what you will never install
						</h3>
						<p className={"mt-3 text-sm/relaxed text-terminal-dim"}>
							<Code>esbuild</Code> is twenty-seven packages, and seventeen of them are
							prebuilt binaries for platforms your bundle is never going to run on.
							Naming the one you are targeting drops them.
						</p>
					</div>
					{/*
					 * Both runs, because the number in the paragraph beside them
					 * is the claim and one transcript would only evidence half
					 * of it. They differ in a single line — `resolved N
					 * packages` — which is in the same place in each, so
					 * stacking them puts the two figures directly above one
					 * another.
					 */}
					<div className={"flex min-w-0 flex-col gap-3"}>
						<Transcript caption={"every platform"} run={runs.everyPlatform} />
						<Transcript caption={"--platform linux"} run={runs.onePlatform} />
					</div>
				</div>
			</Container>
		</section>
	);
}

function InTheBrowser() {
	return (
		<section className={"border-b border-terminal-line py-20"}>
			<Container>
				{/*
				 * Stacked rather than two up, and the transcript is what decides
				 * it: a `--file` run signs off with the command that reproduces
				 * it, which is seventy-one characters, and beside a column of
				 * prose there is nowhere for that to go. Full width at 3xl it
				 * fits with room to spare.
				 */}
				<div className={"mx-auto flex max-w-2xl flex-col items-center text-center"}>
					<Terminal aria-hidden className={"size-5 text-terminal-accent"} />
					<h2 className={"mt-3 text-2xl font-semibold text-terminal-ink"}>
						Or run it without installing it
					</h2>
					<p className={"mt-4 text-sm/relaxed text-terminal-dim"}>
						<Link className={"text-terminal-accent hover:underline"} to={"/run"}>
							/run
						</Link>{" "}
						is a real terminal running the real CLI in a browser tab — the same parser,
						the same resolver, the same output, against the real npm registry. The
						bundles it produces are downloadable, and no file you attach ever leaves the
						tab.
					</p>
					<p className={"mt-3 text-sm/relaxed text-terminal-dim"}>
						The command lives in the address bar, so a refresh keeps it and sharing it
						is copying the URL.
					</p>
					<Link
						className={
							"mt-6 rounded border border-terminal-line px-5 py-2.5 text-sm font-medium text-terminal-ink hover:border-terminal-dim"
						}
						to={"/run"}
					>
						Open the runner
					</Link>
				</div>

				{/* `text-left` because the block above centres its text, and a
				    transcript reading down the middle of the page is not output. */}
				<div className={"mx-auto mt-12 max-w-3xl text-left"}>
					<Transcript run={runs.project} />
				</div>
			</Container>
		</section>
	);
}

function ReadNext() {
	return (
		<section className={"py-20"}>
			<Container>
				<Heading title={"Read next"} />
				<div className={"mt-12 grid gap-4 sm:grid-cols-2"}>
					{readNext.map((card) => (
						<Link
							key={card.splat}
							className={
								"rounded border border-terminal-line p-5 hover:border-terminal-dim"
							}
							params={{ _splat: card.splat }}
							to={"/docs/$"}
						>
							<span className={"block font-medium text-terminal-ink"}>
								{card.title}
							</span>
							<span className={"mt-1 block text-sm/relaxed text-terminal-dim"}>
								{card.description}
							</span>
						</Link>
					))}
				</div>
			</Container>
		</section>
	);
}

function Footer() {
	return (
		<footer className={"border-t border-terminal-line py-10"}>
			<Container>
				<div
					className={
						"flex flex-wrap items-center justify-between gap-4 text-sm text-terminal-dim"
					}
				>
					<Logo />
					<div className={"flex flex-wrap gap-6"}>
						<Link
							className={"hover:text-terminal-ink"}
							params={{ _splat: "" }}
							to={"/docs/$"}
						>
							Documentation
						</Link>
						<Link className={"hover:text-terminal-ink"} to={"/run"}>
							Runner
						</Link>
						<a
							className={"hover:text-terminal-ink"}
							href={"https://github.com/levyyeh/packall"}
							rel={"noreferrer"}
							target={"_blank"}
						>
							GitHub
						</a>
					</div>
				</div>
			</Container>
		</footer>
	);
}

type HeadingProps = {
	title: ReactNode;
	subtitle?: ReactNode;
};

function Heading(props: HeadingProps) {
	const { title, subtitle } = props;

	return (
		<div className={"mx-auto max-w-2xl text-center"}>
			<h2 className={"text-3xl font-semibold tracking-tight text-balance text-terminal-ink"}>
				{title}
			</h2>
			{subtitle === undefined ? null : (
				<p className={"mt-4 text-pretty text-terminal-dim"}>{subtitle}</p>
			)}
		</div>
	);
}

/**
 * Inline code, in the terminal's own font rather than the prose's.
 *
 * Drawn on the *screen* rather than on `terminal-raised`, which is the obvious
 * choice and is wrong in both themes here. `raised` is one step off
 * `terminal-surface`, and this page sits on Fumadocs' background instead —
 * measured at `oklch(0.955)` on `oklch(0.965)` in light, a difference nobody can
 * see, and `oklch(0.24)` on `oklch(0.176)` in dark, where it is visible but
 * raised *above* the page while the transcript beside it is recessed below it.
 * The screen is recessed in both, so a literal looks like the same kind of
 * surface whether it is one word or nine lines.
 *
 * Ink rather than inherited, because these sit in dim prose and a package name
 * is the part of the sentence somebody is scanning for.
 */
function Code(props: PropsWithChildren) {
	const { children } = props;

	return (
		<code
			className={
				"rounded bg-terminal-screen px-1 py-0.5 font-mono text-[0.9em] text-terminal-ink"
			}
		>
			{children}
		</code>
	);
}
