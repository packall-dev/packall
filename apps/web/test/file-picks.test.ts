import { describe, expect, it } from "vitest";

import { createFilePicks, mergePicks } from "../src/features/runner/file-picks";

/** A file whose read finishes when the test says so. */
const pending = (name: string) => {
	const settlers: Array<{
		resolve: (content: string) => void;
		reject: (reason: Error) => void;
	}> = [];
	const promise = new Promise<string>((resolve, reject) => {
		settlers.push({ resolve, reject });
	});

	return {
		file: { name, text: () => promise },
		resolve: (content: string) => settlers[0]?.resolve(content),
		reject: (reason: Error) => settlers[0]?.reject(reason),
	};
};

const settled = (name: string, content: string) => ({ name, text: async () => content });

describe("createFilePicks", () => {
	it("replaces legacy basenames and restored paths without dropping other inputs", async () => {
		const files = await createFilePicks().read([settled("approved.txt", "ms")]);
		const restored = ["/home/user/approved.txt", "other/approved.txt"];
		expect(mergePicks(["approved.txt", "other/approved.txt"], files)).toEqual(restored);
		expect(mergePicks(restored, files)).toEqual(restored);
	});

	it("reads every file in a selection", async () => {
		const picks = createFilePicks();

		expect(
			await picks.read([settled("approved.txt", "ms"), settled("extra.txt", "react")]),
		).toEqual([
			{ path: "/home/user/approved.txt", content: "ms" },
			{ path: "/home/user/extra.txt", content: "react" },
		]);
	});

	it("keeps the newer pick of a name when the older read finishes last", async () => {
		const picks = createFilePicks();
		const older = pending("approved.txt");
		const newer = pending("approved.txt");

		const first = picks.read([older.file, settled("extra.txt", "lodash")]);
		const second = picks.read([newer.file]);
		newer.resolve("ms@2.1.3");
		older.resolve("react@18.2.0");

		expect
			.soft(await second)
			.toEqual([{ path: "/home/user/approved.txt", content: "ms@2.1.3" }]);
		expect.soft(await first).toEqual([{ path: "/home/user/extra.txt", content: "lodash" }]);
	});

	it("keeps the older pick of a name when the newer one cannot be read", async () => {
		const picks = createFilePicks();
		const older = pending("approved.txt");
		const newer = pending("approved.txt");

		const first = picks.read([older.file]);
		const second = picks.read([newer.file]);
		newer.reject(new Error("unreadable"));
		older.resolve("react@18.2.0");

		expect.soft(await second).toEqual([]);
		expect
			.soft(await first)
			.toEqual([{ path: "/home/user/approved.txt", content: "react@18.2.0" }]);
	});

	it("drops a read still pending for a name that is removed", async () => {
		const picks = createFilePicks();
		const replacement = pending("approved.txt");

		const read = picks.read([replacement.file, settled("extra.txt", "lodash")]);
		picks.remove("approved.txt");
		replacement.resolve("ms@2.1.3");

		expect(await read).toEqual([{ path: "/home/user/extra.txt", content: "lodash" }]);
	});

	it("takes a name picked again after it was removed", async () => {
		const picks = createFilePicks();

		picks.remove("approved.txt");

		expect(await picks.read([settled("approved.txt", "ms")])).toEqual([
			{ path: "/home/user/approved.txt", content: "ms" },
		]);
	});

	it("leaves out a file that cannot be read, and keeps the others", async () => {
		const picks = createFilePicks();
		const broken = pending("broken.txt");

		const read = picks.read([broken.file, settled("approved.txt", "ms")]);
		broken.reject(new Error("unreadable"));

		expect(await read).toEqual([{ path: "/home/user/approved.txt", content: "ms" }]);
	});
});
