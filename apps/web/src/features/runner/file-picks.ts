import type { AttachedFile } from "./shell/session";

/** What a pick needs of a browser `File`. */
type Readable = Pick<File, "name" | "text">;

/**
 * Reads picked files for a control that attaches them by name.
 *
 * A name picked again replaces the earlier pick, whichever read finishes
 * first: `read` leaves out a file whose name a later call has claimed, and one
 * that could not be read.
 */
export const createFilePicks = () => {
	const latestByName = new Map<string, number>();
	let count = 0;

	return {
		// Read in the page. There is no upload, and no request is made.
		read: async (picked: ReadonlyArray<Readable>): Promise<ReadonlyArray<AttachedFile>> => {
			count += 1;
			const pick = count;
			for (const file of picked) latestByName.set(file.name, pick);

			// Settled one by one, so a file that cannot be read costs its own
			// chip and not the others'.
			const reads = await Promise.allSettled(
				picked.map(async (file) => ({ name: file.name, content: await file.text() })),
			);

			return reads.flatMap((read) =>
				read.status === "fulfilled" && latestByName.get(read.value.name) === pick
					? read.value
					: [],
			);
		},
	};
};
