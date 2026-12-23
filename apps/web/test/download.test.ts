/**
 * A browser saves files and not folders, so a folder leaves the page as an archive, which `--zip`
 * names. A directory without `--zip` is an error.
 *
 * The tests run a real `Bash`, because the shell quotes, globs and expands `~` before the command
 * sees its arguments.
 */
import { Bash } from "just-bash/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { shellCommands } from "../src/features/runner/shell/commands";

vi.mock("../src/configs/analytics.config", () => ({ analyticsConfig: { enabled: true } }));

const HOME = "/home/user";

type Saved = { readonly name: string; readonly bytes: Uint8Array };

const shellWith = (files: Record<string, string>) => {
	const saved: Array<Saved> = [];
	const bash = new Bash({ cwd: HOME, files, env: { HOME, PWD: HOME } });

	for (const command of shellCommands({
		write: () => {},
		columns: () => 80,
		rows: () => 24,
		input: { acquire: () => () => {} },
		onArtifacts: () => {},
		onDownload: (name, bytes) => saved.push({ name, bytes }),
		signal: () => undefined,
	})) {
		bash.registerCommand(command);
	}

	return {
		saved,
		run: (line: string) => bash.exec(line, { cwd: HOME, env: { PWD: HOME } }),
	};
};

const counting = () => {
	const events: Array<unknown> = [];
	vi.stubGlobal("umami", {
		track: (event: string, data?: object) => events.push({ event, ...data }),
	});
	return events;
};

const entriesOf = (zip: Uint8Array): ReadonlyMap<string, string> => {
	const decoder = new TextDecoder();
	const entries = new Map<string, string>();
	let offset = 0;

	while (new DataView(zip.buffer, zip.byteOffset + offset).getUint32(0, true) === 0x04034b50) {
		const view = new DataView(zip.buffer, zip.byteOffset + offset);
		const size = view.getUint32(18, true);
		const nameLength = view.getUint16(26, true);
		const dataStart = offset + 30 + nameLength + view.getUint16(28, true);
		const name = decoder.decode(zip.subarray(offset + 30, offset + 30 + nameLength));

		entries.set(name, decoder.decode(zip.subarray(dataStart, dataStart + size)));
		offset = dataStart + size;
	}

	return entries;
};

const bundle = {
	[`${HOME}/bundles/react/react.tgz`]: "react",
	[`${HOME}/bundles/react/scheduler.tgz`]: "scheduler",
	[`${HOME}/bundles/bundle-manifest.json`]: "{}",
	[`${HOME}/notes.txt`]: "mine",
};

describe("download", () => {
	it("puts a whole folder in one archive, named as it was asked to be", async () => {
		const shell = shellWith(bundle);
		const result = await shell.run("download --zip bundles bundles");

		expect(result.exitCode).toBe(0);
		expect(shell.saved).toHaveLength(1);
		expect(shell.saved[0]?.name).toBe("bundles.zip");
		expect(entriesOf(shell.saved[0]?.bytes ?? new Uint8Array())).toEqual(
			new Map([
				["bundles/bundle-manifest.json", "{}"],
				["bundles/react/react.tgz", "react"],
				["bundles/react/scheduler.tgz", "scheduler"],
			]),
		);
	});

	it("takes a folder and a file in the same archive", async () => {
		const shell = shellWith(bundle);

		await shell.run("download --zip everything bundles/react notes.txt");

		expect([...entriesOf(shell.saved[0]?.bytes ?? new Uint8Array()).keys()]).toEqual([
			"bundles/react/react.tgz",
			"bundles/react/scheduler.tgz",
			"notes.txt",
		]);
	});

	// Naming a folder and a file inside it must not store the file twice.
	it("stores a file named twice only once", async () => {
		const shell = shellWith(bundle);

		await shell.run("download --zip both bundles bundles/react/react.tgz");

		expect([...entriesOf(shell.saved[0]?.bytes ?? new Uint8Array()).keys()]).toHaveLength(3);
	});

	it("still refuses a folder when there is no archive to put it in", async () => {
		const shell = shellWith(bundle);
		const result = await shell.run("download bundles");

		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("is a directory");
		expect(shell.saved).toEqual([]);
	});

	it("saves nothing at all when one argument of an archive is wrong", async () => {
		const shell = shellWith(bundle);
		const result = await shell.run("download --zip out bundles missing.tgz");

		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("no such file or directory");
		expect(shell.saved).toEqual([]);
	});

	it("says so rather than saving an empty archive", async () => {
		const shell = shellWith(bundle);
		const result = await shell.run("mkdir empty && download --zip empty empty");

		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("is an empty directory");
		expect(shell.saved).toEqual([]);
	});

	// A ZIP entry cannot start with a drive letter, and a file in this shell can.
	it("fails, naming the reason, for a file the archive cannot hold", async () => {
		const shell = shellWith({ ...bundle, [`${HOME}/C:notes.txt`]: "drive" });
		const result = await shell.run("download --zip out notes.txt C:notes.txt");

		expect.soft(result.exitCode).toBe(1);
		expect.soft(result.stderr).toContain("drive letter");
		expect.soft(shell.saved).toEqual([]);
	});

	it("saves each file on its own when no archive is named", async () => {
		const shell = shellWith(bundle);
		const result = await shell.run("download bundles/react/*.tgz");

		expect(result.exitCode).toBe(0);
		expect(shell.saved.map((file) => file.name)).toEqual([
			`${HOME}/bundles/react/react.tgz`,
			`${HOME}/bundles/react/scheduler.tgz`,
		]);
	});
});

describe("download, as counted", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("counts one download however many files it hands over, as files or one ZIP", async () => {
		const events = counting();
		await shellWith(bundle).run("download bundles/react/*.tgz");
		await shellWith(bundle).run("download --zip bundles bundles");

		expect(events).toEqual([
			{ event: "download", kind: "file" },
			{ event: "download", kind: "zip" },
		]);
	});

	it("counts nothing when nothing was handed over", async () => {
		const events = counting();
		await shellWith(bundle).run("download missing.tgz");
		await shellWith(bundle).run("download --zip bundles bundles missing.tgz");

		expect(events).toEqual([]);
	});
});
