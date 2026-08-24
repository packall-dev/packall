import { describe, expect, it } from "vitest";

import { downloadCommandOver } from "../src/features/runner/artifact-view";
import type { Artifact } from "../src/features/runner/shell/artifacts";

const artifact = (path: string): Artifact => ({
	path,
	summaryPaths: ["/home/user/IMPORT.md", "/home/user/bundle-manifest.json"],
	bytes: 10,
	command: "packall react",
	at: new Date(0),
});

describe("downloadCommandOver", () => {
	it("downloads files separately when the ZIP name is empty", () => {
		expect(
			downloadCommandOver(
				[
					artifact("/home/user/react/@19.2.8.tgz"),
					artifact("/home/user/bundle/react/@19.2.8.tgz"),
				],
				"  ",
			),
		).toBe("download /home/user/react/@19.2.8.tgz /home/user/bundle/react/@19.2.8.tgz");
	});

	it("adds each run summary once to a named ZIP", () => {
		expect(
			downloadCommandOver(
				[
					artifact("/home/user/react/@19.2.8.tgz"),
					artifact("/home/user/bundle/react/@19.2.8.tgz"),
				],
				"offline bundle",
			),
		).toBe(
			'download --zip "offline bundle" /home/user/react/@19.2.8.tgz /home/user/IMPORT.md /home/user/bundle-manifest.json /home/user/bundle/react/@19.2.8.tgz',
		);
	});
});
