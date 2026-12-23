/**
 * The archive under test is packed by the real packer and gzipped, as `layerArchiver` does it. A
 * handmade fixture would prove nothing about the bundles this reads.
 */
import { Bash } from "just-bash/browser";
import { beforeAll, describe, expect, it } from "vitest";

import { shellCommands } from "../src/features/runner/shell/commands";
import { createTar } from "../src/features/runner/shell/tar";

const HOME = "/home/user";

const shellWith = (files: Record<string, Uint8Array | string>) => {
	const bash = new Bash({ cwd: HOME, env: { HOME, PWD: HOME } });

	for (const command of shellCommands({
		write: () => {},
		columns: () => 80,
		rows: () => 24,
		input: { acquire: () => () => {} },
		onArtifacts: () => {},
		onDownload: () => {},
		signal: () => undefined,
	})) {
		bash.registerCommand(command);
	}

	const ready = Promise.all(
		Object.entries(files).map(([path, content]) => bash.fs.writeFile(path, content)),
	);

	return {
		fs: bash.fs,
		run: async (line: string) => {
			await ready;

			return bash.exec(line, { cwd: HOME, env: { PWD: HOME } });
		},
	};
};

/** A tarball shaped like the ones a run writes: an npm `package/` tree, gzipped. */
let bundle: Uint8Array;
let plain: Uint8Array;

beforeAll(async () => {
	const encoder = new TextEncoder();
	plain = await createTar(
		[
			{ path: "package/package.json", bytes: encoder.encode('{"name":"is-odd"}\n\n\n') },
			{ path: "package/index.js", bytes: encoder.encode("module.exports=1;\n") },
		],
		false,
	);
	bundle = new Uint8Array(
		await new Response(
			new Blob([plain as BlobPart]).stream().pipeThrough(new CompressionStream("gzip")),
		).arrayBuffer(),
	);
});

describe("tar", () => {
	it("lists what is inside a bundle a run produced", async () => {
		const shell = shellWith({ [`${HOME}/is-odd-3.0.1.tgz`]: bundle });
		const result = await shell.run("tar -tzf is-odd-3.0.1.tgz");

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toBe("package/package.json\npackage/index.js\n");
	});

	it("unpacks one, and the files come out as they went in", async () => {
		const shell = shellWith({ [`${HOME}/is-odd-3.0.1.tgz`]: bundle });
		const result = await shell.run("tar -xzf is-odd-3.0.1.tgz && cat package/index.js");

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toContain("module.exports=1;");
	});

	it.each([
		["package/index.js", "module.exports=1;\n"],
		["package/", '{"name":"is-odd"}\n\n\nmodule.exports=1;\n'],
		["", '{"name":"is-odd"}\n\n\nmodule.exports=1;\n'],
	])("prints %j with -O and writes nothing", async (path, expected) => {
		const shell = shellWith({ [`${HOME}/bundle.tgz`]: bundle });
		const result = await shell.run(`tar -xzOf bundle.tgz ${path}`);

		expect.soft(result.stdout).toBe(expected);
		expect.soft(result.exitCode).toBe(0);
		expect.soft(await shell.fs.readdir(HOME)).toEqual(["bundle.tgz"]);
	});

	it("keeps the bytes of a file printed with -O", async () => {
		const shell = shellWith({ [`${HOME}/note.txt`]: "café ✓" });
		const result = await shell.run(
			"tar -cf a.tar note.txt && tar -xOf a.tar > copy.txt; tar -xOf a.tar",
		);

		expect.soft(await shell.fs.readFile(`${HOME}/copy.txt`)).toBe("café ✓");
		expect.soft(result.stdout).toBe("café ✓");
	});

	it("prints a file larger than one chunk unchanged", async () => {
		const bytes = Uint8Array.from({ length: 20_000 }, (_, at) => at % 256);
		const archive = await createTar([{ path: "big.bin", bytes }], false);
		const shell = shellWith({ [`${HOME}/big.tar`]: archive });
		await shell.run("tar -xOf big.tar > copy.bin");

		expect(await shell.fs.readFileBuffer(`${HOME}/copy.bin`)).toEqual(bytes);
	});

	it("extracts only the entries it is given", async () => {
		const shell = shellWith({ [`${HOME}/bundle.tgz`]: bundle });

		expect.soft((await shell.run("tar -xzf bundle.tgz package/index.js")).exitCode).toBe(0);
		expect.soft(await shell.fs.readdir(`${HOME}/package`)).toEqual(["index.js"]);

		const missing = await shell.run("tar -xzf bundle.tgz nope.txt package/package.json");
		expect.soft(missing.exitCode).toBe(2);
		expect.soft(missing.stderr).toBe("tar: nope.txt: not found in archive\n");
		expect.soft(await shell.fs.readdir(`${HOME}/package`)).toEqual(["index.js"]);
	});

	it("keeps a path that repeats the destination or the archive name", async () => {
		const shell = shellWith({ [`${HOME}/out/a.txt`]: "a", [`${HOME}/other.txt`]: "b" });
		await shell.run("tar -cf pair.tar out other.txt");

		expect.soft((await shell.run("tar -xf pair.tar -C out out")).exitCode).toBe(0);
		expect.soft(await shell.fs.exists(`${HOME}/out/out/a.txt`)).toBe(true);
		expect.soft(await shell.fs.exists(`${HOME}/out/other.txt`)).toBe(false);

		const absent = await shell.run("tar -tf pair.tar pair.tar");
		expect.soft(absent.exitCode).toBe(2);
		expect.soft(absent.stderr).toBe("tar: pair.tar: not found in archive\n");
	});

	it("reads an archive name that looks like a flag as a name", async () => {
		const shell = shellWith({ [`${HOME}/note.txt`]: "note" });
		const result = await shell.run("tar -cf -O note.txt && rm note.txt && tar -xf -O");

		expect.soft(result.stdout).toBe("");
		expect.soft(await shell.fs.readFile(`${HOME}/note.txt`)).toBe("note");
	});

	// `-z` is accepted and ignored, as in GNU tar: the first two bytes of the file say whether it
	// is gzipped.
	it("does not need to be told the archive is gzipped", async () => {
		const shell = shellWith({ [`${HOME}/bundle.tgz`]: bundle, [`${HOME}/bare.tar`]: plain });

		expect((await shell.run("tar -tf bundle.tgz")).stdout).toContain("package/index.js");
		expect((await shell.run("tar -tf bare.tar")).stdout).toContain("package/index.js");
	});

	it("makes one, and reads back what it made", async () => {
		const shell = shellWith({
			[`${HOME}/src/one.txt`]: "first",
			[`${HOME}/src/two.txt`]: "second",
		});
		const result = await shell.run(
			"tar -czf out.tgz src && rm -r src && tar -xzf out.tgz && cat src/one.txt src/two.txt",
		);

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toContain("firstsecond");
	});

	// An mtime would change a bundle's bytes on every build, so two builds could not be compared.
	it("packs reproducibly, so the same tree twice is the same archive", async () => {
		const shell = shellWith({ [`${HOME}/src/one.txt`]: "first" });

		await shell.run("tar -cf a.tar src");
		await shell.run("tar -cf b.tar src");

		expect(await shell.fs.readFileBuffer(`${HOME}/a.tar`)).toEqual(
			await shell.fs.readFileBuffer(`${HOME}/b.tar`),
		);
	});

	it("refuses an entry that would climb out of the destination", async () => {
		const escaping = await createTar(
			[{ path: "../escaped.txt", bytes: new TextEncoder().encode("nope") }],
			false,
		);
		const shell = shellWith({ [`${HOME}/escape.tar`]: escaping });
		const result = await shell.run("tar -xf escape.tar -C out");

		expect(result.stderr).toContain("refusing to write outside out");
		expect(await shell.fs.exists(`${HOME}/escaped.txt`)).toBe(false);
	});

	it("says what is wrong rather than throwing", async () => {
		const shell = shellWith({ [`${HOME}/notes.txt`]: "not an archive at all" });

		expect((await shell.run("tar -tf missing.tgz")).stderr).toContain("cannot open");
		expect((await shell.run("tar -tf notes.txt")).stderr).toContain("does not look like a tar");
		expect((await shell.run("tar -tf")).exitCode).toBe(2);
		expect((await shell.run("tar -xzf")).exitCode).toBe(2);
	});
});
