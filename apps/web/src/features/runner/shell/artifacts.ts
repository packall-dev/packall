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
 * **Existence is asked of the file, not of the path.** A rename is the case
 * where those two answers differ: `mv bundle.tgz offline.tgz` leaves nothing at
 * the old path and has thrown nothing away, and a list that dropped the entry
 * would be reporting a deletion that did not happen. Every artifact therefore
 * carries the filesystem's own token for the file — see `identity` — and the
 * check follows it. That is what lets the tree offer renaming at all, and it
 * costs nothing to `mv` typed at the prompt, which is the same operation.
 *
 * It lives as long as the tab does. Nothing is persisted — there is no
 * storage, no cache, no service worker — so a reload starts from nothing,
 * which is the same promise the upload disclaimer makes about attached files.
 */

export type Artifact = {
	/** Absolute path in the terminal's filesystem. */
	readonly path: string;
	/**
	 * What the *file* is, as opposed to where it is.
	 *
	 * `mv` moves a file without changing it, so a list keyed on paths alone
	 * loses a bundle the moment anybody renames one — and renaming is a thing
	 * the tree offers and `mv` has always done. The in-memory filesystem hands
	 * out a stable token per file (`memfs:1`), which survives a move of the
	 * file *or of a directory above it*, so the reconciliation after each
	 * command can follow an artifact instead of forgetting it.
	 *
	 * Optional because `FsStat.identity` is: a backend is allowed not to have
	 * one. Without it the old rule applies — the path is the identity, and a
	 * rename reads as a delete.
	 */
	readonly identity: string | undefined;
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
	 * Follows one artifact to where it now is.
	 *
	 * Called before `retain` and for the same reason: the caller has just
	 * looked at the filesystem, and what it found was the same file under
	 * another name. Nothing else about the artifact changes — it is the same
	 * bytes from the same run, so the command that produced it is still the
	 * command that produced it.
	 */
	readonly move: (from: string, to: string) => void;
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
