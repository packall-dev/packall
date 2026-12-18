/**
 * Which preview a Vercel build is, from `VERCEL_ENV` and the branch alone.
 *
 * `channel` is `"next"` for the `next` branch, `"preview"` for any other
 * preview, and empty for production and for any build off Vercel. `revision`
 * is the commit SHA, and only on a preview.
 */
export function previewDeployment(
	vercelEnv: string | undefined,
	branch: string | undefined,
	sha: string | undefined,
) {
	if (vercelEnv !== "preview") return { channel: "", revision: "" };

	return { channel: branch === "next" ? "next" : "preview", revision: sha?.trim() ?? "" };
}
