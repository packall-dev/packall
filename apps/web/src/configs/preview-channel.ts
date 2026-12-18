/**
 * The channel a Vercel preview deployment builds: `next` for the `next` branch,
 * `preview` for any other branch, and `""` outside a preview deployment.
 */
export function previewChannel(vercelEnv: string | undefined, ref: string | undefined) {
	if (vercelEnv !== "preview") return "";
	return ref === "next" ? "next" : "preview";
}
