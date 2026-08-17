/**
 * The questions somebody asks before they install anything.
 *
 * Every answer here is a claim the documentation already makes. That is the
 * same rule the transcripts follow: the landing page is the one place a tool
 * describes itself with nobody checking, so nothing on it may be true only
 * here.
 *
 * Nine, where there were eleven and each ran to a paragraph. An answer nobody
 * finishes reading is an objection that was not handled, so every one of these
 * is two sentences at most and the two that only repeated the hero are gone.
 */

export type Question = {
	readonly question: string;
	readonly answer: string;
};

export const questions: readonly Question[] = [
	{
		question: "Does the restricted network need to reach npm?",
		answer: "No. You run packall where the registry is reachable, carry the tarballs across however you move files, and import them on the other side.",
	},
	{
		question: "How is this different from npm pack?",
		answer: "npm pack gives you one package without its dependencies. packall walks the whole closure, verifies every checksum, and records what it did.",
	},
	{
		question: "What is inside a bundle?",
		answer: "Package tarballs in the layout every registry serves, plus bundle-manifest.json naming each version, source and the edge that pulled it in.",
	},
	{
		question: "Can I bundle a whole project?",
		answer: "Point --file at a package.json, a lockfile, or a list of approved names. A lockfile beside it pins the run, and the output says so.",
	},
	{
		question: "Does it work with Artifactory, Nexus or Verdaccio?",
		answer: "Both directions. Registries and tokens come from your .npmrc. Proxy settings are the one thing it does not read.",
	},
	{
		question: "What if a checksum does not match?",
		answer: "The download is discarded and the run stops rather than warning and carrying on.",
	},
	{
		question: "Will it include the binaries the target machine needs?",
		answer: "By default, for every platform. Pass --platform when you know the target and want the rest left behind.",
	},
	{
		question: "How do I run it in CI?",
		answer: "--yes takes every default, --json writes a summary to stdout, --quiet drops everything but warnings and errors.",
	},
	{
		question: "What does it cost?",
		answer: "Nothing. MIT licensed, no account, no telemetry.",
	},
];
