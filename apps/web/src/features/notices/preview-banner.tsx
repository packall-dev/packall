import { ArrowLeft } from "lucide-react";

import { appConfig } from "@/configs/app.config";
import type { PreviewChannel } from "@/configs/deployment.config";
import { deploymentConfig, shortRevision } from "@/configs/deployment.config";
import { newIssueUrl } from "@/lib/new-issue-url";

const previewLabels = {
	next: "Next preview",
	preview: "Branch preview",
} as const satisfies Record<PreviewChannel, string>;

/** `min-h-6` keeps each link a 24px target in a line of 12px text. */
const linkClass =
	"inline-flex min-h-6 items-center rounded underline underline-offset-4 hover:text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none";

/**
 * Says that this is a preview, on every page of one, and cannot be dismissed.
 * Nothing on production or on a build off Vercel.
 */
export function PreviewBanner() {
	const { previewChannel, revision, stableUrl } = deploymentConfig;
	if (previewChannel === undefined) return null;

	const label = previewLabels[previewChannel];
	const short = shortRevision(revision);

	return (
		<aside
			aria-label={"Preview deployment"}
			className={
				"shrink-0 border-t-2 border-b border-terminal-line border-t-terminal-warning bg-terminal-raised px-4 py-1 text-xs text-terminal-dim"
			}
		>
			<div
				className={
					"mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center"
				}
			>
				<p className={"inline-flex items-center gap-2 font-semibold text-terminal-ink"}>
					<span aria-hidden className={"size-2 rounded-full bg-terminal-warning"} />
					{label} · Unreleased
					{short !== "" && (
						<a
							className={`font-mono font-normal text-terminal-dim ${linkClass}`}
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
				<p>npm still installs the published version.</p>
				<p className={"inline-flex items-center gap-4"}>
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
					<a className={`gap-1 ${linkClass}`} href={stableUrl}>
						<ArrowLeft aria-hidden className={"size-3"} />
						Stable site
					</a>
				</p>
			</div>
		</aside>
	);
}
