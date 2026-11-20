export function analyticsDeployment(
	branch: string | undefined,
	deployed: boolean,
	websiteId: string | undefined,
) {
	return {
		enabled: deployed && (branch === "main" || branch === "next") && Boolean(websiteId?.trim()),
		tag: branch === "next" ? "next" : "main",
	};
}
