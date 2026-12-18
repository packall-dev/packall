import { ArrowLeft } from "lucide-react";

import { appConfig } from "@/configs/app.config";
import type { PreviewChannel } from "@/configs/deployment.config";
import { deploymentConfig, shortRevision } from "@/configs/deployment.config";
import { newIssueUrl } from "@/lib/new-issue-url";

const previewLabels = {
	next: "Next preview",
	preview: "Branch preview",
} as const satisfies Record<PreviewChannel, string>;

// Inline blocks in the banner's 24px line, so each link is a 24px target and
// every run of text, in either font, sits on one baseline.
const linkClass =
	"inline-block rounded underline underline-offset-4 hover:text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none";

/**
 * Sets `--preview-banner-offset` to the banner's visible height, which falls to
 * zero as it scrolls away. The docs sidebar and table of contents use it to
 * clear the banner.
 */
function publishOffset(banner: HTMLElement) {
	const root = document.documentElement;
	let frame = 0;
	const update = () => {
		frame = 0;
		const offset = Math.max(0, banner.getBoundingClientRect().bottom);
		root.style.setProperty("--preview-banner-offset", `${offset}px`);
	};
	const schedule = () => {
		if (frame === 0) frame = requestAnimationFrame(update);
	};
	const resize = new ResizeObserver(schedule);

	update();
	resize.observe(banner);
	window.addEventListener("scroll", schedule, { passive: true });
	window.addEventListener("resize", schedule);

	return () => {
		cancelAnimationFrame(frame);
		resize.disconnect();
		window.removeEventListener("scroll", schedule);
		window.removeEventListener("resize", schedule);
		root.style.removeProperty("--preview-banner-offset");
	};
}

/** Cannot be dismissed. Renders nothing on production or outside Vercel. */
export function PreviewBanner() {
	const { previewChannel, revision, stableUrl } = deploymentConfig;
	if (previewChannel === undefined) return null;

	const label = previewLabels[previewChannel];
	const short = shortRevision(revision);

	return (
		<aside
			ref={publishOffset}
			aria-label={"Preview deployment"}
			className={
				"shrink-0 border-t-2 border-b border-terminal-line border-t-terminal-warning bg-terminal-raised px-4 py-1 text-xs text-terminal-dim"
			}
		>
			<div
				className={
					"mx-auto flex max-w-6xl flex-wrap items-baseline justify-center gap-x-4 gap-y-1 text-center leading-6"
				}
			>
				<p className={"font-semibold text-terminal-ink"}>
					<span
						aria-hidden
						className={
							"mr-2 inline-block size-2 rounded-full bg-terminal-warning align-middle"
						}
					/>
					{label} · Unreleased
					{short !== "" && (
						<a
							className={`ml-2 font-mono font-normal text-terminal-dim ${linkClass}`}
							href={`${appConfig.source.url}/-/commit/${revision}`}
							rel={"noreferrer"}
							target={"_blank"}
							aria-label={`Revision ${short} on GitLab`}
							title={`Revision ${short}`}
						>
							{short}
						</a>
					)}
				</p>
				<p className={"inline-flex items-baseline gap-4"}>
					<a
						className={linkClass}
						href={newIssueUrl({
							template: "bug",
							title: `${label}${short ? ` ${short}` : ""}: `,
						})}
						rel={"noreferrer"}
						target={"_blank"}
					>
						Send feedback
					</a>
					<a className={linkClass} href={stableUrl}>
						<ArrowLeft aria-hidden className={"mr-1 inline size-3 align-middle"} />
						Stable site
					</a>
				</p>
			</div>
		</aside>
	);
}
