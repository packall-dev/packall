/**
 * What the tool produced, as opposed to what you did.
 *
 * A bundle in this terminal is a real file in a real virtual filesystem, so
 * "which of these can I download" is a question the filesystem cannot answer:
 * `ls` shows the manifest you wrote by hand next to the tarball the run just
 * built, and they look identical. The difference is provenance, so provenance
 * is what is recorded — every path written *by a `packall` run*, at the moment
 * it was written, and nothing else.
 *
 * That is deliberately narrower than "everything downloadable". A file you
 * created with `echo > notes.txt` is yours and is not listed here; you can
 * still `download notes.txt`. The list is an answer to "what did that command
 * make", which is the question somebody actually has after watching one run.
 *
 * **It is checked against the filesystem after every command.** Provenance
 * says what may enter the list; existence says what stays in it. So deleting a
 * bundle removes it from here whether that was a button or an `rm` somebody
 * typed, and the panel cannot end up advertising a download of a file that is
 * no longer there.
 *
 * It lives as long as the tab does. Nothing is persisted — there is no
 * storage, no cache, no service worker — so a reload starts from nothing,
 * which is the same promise the upload disclaimer makes about attached files.
 */

export type Artifact = {
	/** Absolute path in the terminal's filesystem. */
	readonly path: string;
	/** Loose bundle metadata written by the same run, for named bulk downloads. */
	readonly summaryPaths: ReadonlyArray<string>;
	readonly bytes: number;
	/** The command that produced it, as it was typed. */
	readonly command: string;
	readonly at: Date;
};

export type ArtifactStore = {
	readonly list: () => ReadonlyArray<Artifact>;
	/**
	 * Records what one run wrote.
	 *
	 * Taken as a set at the end of a run rather than one path at a time,
	 * because a run that fails halfway leaves a partial tree that nobody
	 * should be offered a download of.
	 */
	readonly add: (artifacts: ReadonlyArray<Artifact>) => void;
	/**
	 * Drops everything not in `paths`.
	 *
	 * The list is checked against the filesystem after every command rather
	 * than edited by the buttons that delete things, because `rm` is a command
	 * and somebody can simply type it. Deriving the list from what is actually
	 * there means the panel and `ls` cannot disagree — which they would, the
	 * first time anybody deleted a bundle without using the button.
	 */
	readonly retain: (paths: ReadonlySet<string>) => void;
	/** Notifies when the list changes, so a panel can follow it. */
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

			// A path written twice is one artifact, at its newer version — which
			// is what re-running the same command into the same `--out` does.
			const replaced = new Set(produced.map((artifact) => artifact.path));
			artifacts = [...artifacts.filter((a) => !replaced.has(a.path)), ...produced];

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
