export type Artifact = {
	/** Absolute path in the terminal's filesystem. */
	readonly path: string;
	/**
	 * What the file is, as opposed to where it is: the filesystem's token for it, such as
	 * `memfs:1`. It survives a move of the file or of a directory above it, so the panel can follow
	 * a rename. Absent when the backend has none, and the path is then the identity.
	 */
	readonly identity: string | undefined;
	readonly bytes: number;
	/** As typed. */
	readonly command: string;
	readonly at: Date;
};

export type ArtifactStore = {
	readonly list: () => ReadonlyArray<Artifact>;
	/**
	 * Records what one run wrote. Taken as a set at the end, because a run that fails halfway
	 * leaves a partial tree.
	 */
	readonly add: (artifacts: ReadonlyArray<Artifact>) => void;
	/** An attachment replaced a run's output at this path. */
	readonly remove: (path: string) => void;
	/**
	 * Follows a file to its new path. Call it before `retain`, which would otherwise drop the
	 * artifact.
	 */
	readonly move: (from: string, to: string) => void;
	/**
	 * Drops everything not in `paths`. The list is checked against the filesystem after every
	 * command, because `rm` can be typed as well as clicked.
	 */
	readonly retain: (paths: ReadonlySet<string>) => void;
	readonly subscribe: (listener: () => void) => () => void;
};

export const createArtifactStore = (): ArtifactStore => {
	let artifacts: ReadonlyArray<Artifact> = [];
	const listeners = new Set<() => void>();

	const announce = () => {
		for (const listener of listeners) listener();
	};

	return {
		list: () => artifacts,

		add: (produced) => {
			if (produced.length === 0) return;

			// A rerun into the same `--out` replaces the artifact at that path.
			const replaced = new Set(produced.map((artifact) => artifact.path));
			artifacts = [...artifacts.filter((a) => !replaced.has(a.path)), ...produced];

			announce();
		},

		remove: (path) => {
			const remaining = artifacts.filter((artifact) => artifact.path !== path);
			if (remaining.length === artifacts.length) return;
			artifacts = remaining;
			announce();
		},

		move: (from, to) => {
			if (from === to) return;

			const moved = artifacts.map((artifact) =>
				artifact.path === from ? { ...artifact, path: to } : artifact,
			);
			if (moved.every((artifact, at) => artifact === artifacts[at])) return;

			artifacts = moved;
			announce();
		},

		retain: (paths) => {
			const surviving = artifacts.filter((artifact) => paths.has(artifact.path));
			if (surviving.length === artifacts.length) return;

			artifacts = surviving;
			announce();
		},

		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
};
