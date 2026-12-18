/**
 * Reads only `VERCEL_ENV` and the branch. `channel` is `"next"` for the `next`
 * branch, `"preview"` for any other preview, and empty on production and
 * outside Vercel. `revision` is the commit SHA on a preview, otherwise empty.
 */
export function previewDeployment(
	vercelEnv: string | undefined,
	branch: string | undefined,
	sha: string | undefined,
) {
	if (vercelEnv !== "preview") return { channel: "", revision: "" };

	return { channel: branch === "next" ? "next" : "preview", revision: sha?.trim() ?? "" };
}
