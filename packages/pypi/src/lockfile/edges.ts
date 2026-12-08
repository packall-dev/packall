import type { LockedEdge } from "@packall/core";
import { lockedKey } from "@packall/core";
import type { PypiEdgeMetadata } from "../metadata/core-metadata.js";

/** Both markers, where both are given. */
export const bothMarkers = (a: string | undefined, b: string | undefined): string | undefined =>
	a === undefined ? b : b === undefined ? a : `(${a}) and (${b})`;

/** Either of two markers. An edge with none holds everywhere, and so does the merge. */
const eitherMarker = (a: string | undefined, b: string | undefined): string | undefined =>
	a === undefined || b === undefined ? undefined : a === b ? a : `(${a}) or (${b})`;

/**
 * One edge to each package, where several reach it. The merged edge holds
 * where any of them does, is optional only if all of them are, and asks for
 * every extra any of them asks for.
 */
export const mergeEdges = (
	edges: ReadonlyArray<LockedEdge<PypiEdgeMetadata>>,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> => {
	const merged = new Map<string, LockedEdge<PypiEdgeMetadata>>();
	for (const edge of edges) {
		const key = lockedKey(edge.name, edge.version);
		const seen = merged.get(key);
		merged.set(
			key,
			seen === undefined
				? edge
				: {
						...seen,
						optional: seen.optional && edge.optional,
						metadata: {
							...seen.metadata,
							extras: [
								...new Set([...seen.metadata.extras, ...edge.metadata.extras]),
							],
							marker: eitherMarker(seen.metadata.marker, edge.metadata.marker),
						},
					},
		);
	}
	return [...merged.values()];
};
