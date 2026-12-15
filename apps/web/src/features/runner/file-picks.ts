import { HOME } from "@/lib/browser/path";
import type { AttachedFile } from "./shell/session";

type Readable = Pick<File, "name" | "text">;

const attachmentPath = (name: string) => (name.includes("/") ? name : `${HOME}/${name}`);

/** The form and the shell must agree on a path even after a queued `cd`. */
export const readAttachment = async (file: Readable): Promise<AttachedFile> => ({
	path: attachmentPath(file.name),
	content: await file.text(),
});

/** Older links carried the basename. Reattaching replaces that chip in place. */
export const mergePicks = (paths: ReadonlyArray<string>, files: ReadonlyArray<AttachedFile>) => {
	const picked = new Set(files.map((file) => file.path));
	const current = paths.map((path) =>
		picked.has(attachmentPath(path)) ? attachmentPath(path) : path,
	);
	return [...new Set([...current, ...picked])];
};

/**
 * The newest pick of a name that could be read is the one that stays,
 * whichever read finishes first: `read` leaves out a file when a later call
 * has already returned one of that name, and a file that could not be read.
 * `remove` takes a name out, along with any read of it still pending.
 */
export const createFilePicks = () => {
	// For each name, the latest call that returned it or removed it.
	const settledByName = new Map<string, number>();
	let count = 0;

	return {
		remove: (name: string): void => {
			count += 1;
			settledByName.set(attachmentPath(name), count);
		},

		// Read in the page. There is no upload, and no request is made.
		read: async (picked: ReadonlyArray<Readable>): Promise<ReadonlyArray<AttachedFile>> => {
			count += 1;
			const pick = count;

			// Settled one by one, so a file that cannot be read costs its own
			// chip and not the others'.
			const reads = await Promise.allSettled(picked.map(readAttachment));

			return reads.flatMap((read) => {
				if (read.status === "rejected") return [];
				if ((settledByName.get(read.value.path) ?? 0) > pick) return [];

				// Recorded only for a file that was read, so a later pick that
				// fails leaves the earlier one of its name in place.
				settledByName.set(read.value.path, pick);
				return read.value;
			});
		},
	};
};
