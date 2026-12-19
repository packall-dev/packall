import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

type Version = { name: string; version: string; dist: { tarball: string; integrity?: string } };
type Packument = {
	name: string;
	"dist-tags": Record<string, string>;
	versions: Record<string, Version>;
};
type Publication = Packument & { _attachments: Record<string, { data: string }> };

const timeoutMs = 180_000;

// `npm publish` refuses each of these under its default tag or provenance setting: a version
// below one already published, a prerelease, and a package that asks for provenance.
const fixtures = [
	{ name: "dep", version: "2.0.0" },
	{ name: "dep", version: "1.0.0" },
	{ name: "dep", version: "3.0.0-rc.1" },
	{ name: "@acme/old", version: "1.0.0", dependencies: { dep: "^1.0.0" } },
	{
		name: "@acme/new",
		version: "1.0.0",
		dependencies: { dep: "^2.0.0" },
		publishConfig: { provenance: true },
	},
];
const ids = fixtures.map(({ name, version }) => `${name}@${version}`).toSorted();

/** The registry the bundle is made from, then the empty one it is imported into. */
const source = new Map<string, Packument>();
const target = new Map<string, Packument>();
const tarballs = new Map<string, Buffer>();
const refused = new Set<string>();
let refuseFirst = false;
let cwd: string;
let origin: string;

/** Stores what `npm publish` sends: one version, its tag and its tarball. */
const store = ({ _attachments: attachments, ...body }: Publication) => {
	const [attachment] = Object.values(attachments);
	const [entry] = Object.values(body.versions);
	if (!attachment || !entry) throw new Error(`Nothing to store for ${body.name}`);
	const file = `target/${body.name}/${entry.version}.tgz`;
	tarballs.set(file, Buffer.from(attachment.data, "base64"));
	const known = target.get(body.name);
	target.set(body.name, {
		name: body.name,
		"dist-tags": { ...known?.["dist-tags"], ...body["dist-tags"] },
		versions: {
			...known?.versions,
			[entry.version]: {
				...entry,
				dist: { ...entry.dist, tarball: `${origin}/file/${file}` },
			},
		},
	});
};

const server = createServer(async (request, response) => {
	const { pathname } = new URL(request.url ?? "/", origin);
	const [, side, ...rest] = decodeURIComponent(pathname).split("/");
	const path = rest.join("/");
	if (side === "file") return response.end(tarballs.get(path));
	if (request.method === "PUT") {
		const body: Publication = JSON.parse(await text(request));
		if (refuseFirst) {
			refuseFirst = false;
			refused.add(`${body.name}@${Object.keys(body.versions).join()}`);
			response.statusCode = 403;
			return response.end("{}");
		}
		store(body);
		return response.end("{}");
	}
	const packument = (side === "source" ? source : target).get(path);
	response.statusCode = packument || path === "" ? 200 : 404;
	return response.end(JSON.stringify(packument ?? {}));
});

const run = async (command: string, args: readonly string[], dir = cwd) => {
	const home = join(cwd, "home");
	const child = spawn(command, args, {
		cwd: dir,
		// `npm` is a `.cmd` shim on Windows, which only a shell can start.
		shell: command === "npm" && process.platform === "win32",
		timeout: timeoutMs / 2,
		env: {
			PATH: process.env.PATH,
			SystemRoot: process.env.SystemRoot,
			ComSpec: process.env.ComSpec,
			HOME: home,
			USERPROFILE: home,
			APPDATA: home,
			LOCALAPPDATA: home,
			TEMP: cwd,
			TMP: cwd,
			TMPDIR: cwd,
			NPM_CONFIG_USERCONFIG: join(home, "user.npmrc"),
			NPM_CONFIG_GLOBALCONFIG: join(home, "global.npmrc"),
			NPM_CONFIG_CACHE: join(cwd, basename(dir) + "-cache"),
			NPM_CONFIG_UPDATE_NOTIFIER: "false",
			NPM_CONFIG_AUDIT: "false",
			NPM_CONFIG_FUND: "false",
			NPM_CONFIG_FETCH_RETRIES: "0",
		},
	});
	const [stdout, stderr] = await Promise.all([
		text(child.stdout),
		text(child.stderr),
		once(child, "close"),
	]);
	return { status: child.exitCode, stdout, stderr };
};

beforeAll(async () => {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing registry address");
	origin = `http://127.0.0.1:${address.port}`;
	cwd = await realpath(await mkdtemp(join(tmpdir(), "packall-import-")));
	await mkdir(join(cwd, "home"));
	await writeFile(
		join(cwd, "home/user.npmrc"),
		`//127.0.0.1:${address.port}/target/:_authToken=test\n`,
	);

	const dirs = await Promise.all(
		fixtures.map(async (manifest, index) => {
			const dir = join(cwd, `fixture-${index}`);
			await mkdir(dir);
			const main =
				manifest.name === "dep" ? JSON.stringify(manifest.version) : 'require("dep")';
			await writeFile(join(dir, "package.json"), JSON.stringify(manifest));
			await writeFile(join(dir, "index.js"), `module.exports = ${main};`);
			return `./${basename(dir)}`;
		}),
	);
	const packed = await run("npm", ["pack", "--json", ...dirs]);
	if (packed.status !== 0) throw new Error(packed.stderr);
	const results: ReadonlyArray<{ filename: string; integrity: string }> = JSON.parse(
		packed.stdout,
	);
	for (const [index, { filename, integrity }] of results.entries()) {
		const manifest = fixtures[index];
		if (!manifest) throw new Error(`Unexpected tarball ${filename}`);
		const { name, version } = manifest;
		const file = `source/${name}/${version}.tgz`;
		tarballs.set(file, readFileSync(join(cwd, filename)));
		const known = source.get(name);
		source.set(name, {
			name,
			"dist-tags": { latest: known?.["dist-tags"].latest ?? version },
			versions: {
				...known?.versions,
				[version]: { ...manifest, dist: { tarball: `${origin}/file/${file}`, integrity } },
			},
		});
	}
}, timeoutMs);

afterAll(async () => {
	server.close();
	server.closeAllConnections();
	await rm(cwd, { recursive: true, force: true });
});

// `bash` on a Windows PATH can be WSL's, which sees neither this npm nor these paths.
const bash =
	process.platform === "win32"
		? join(
				execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(),
				"../../../bin/bash.exe",
			)
		: "bash";

/** Bundles the fixtures and returns the guide's command, with the directory it is run from. */
const bundle = async (layout: "flat" | "dir", name: string) => {
	const root = join(cwd, name);
	const out = join(root, "bundle");
	await mkdir(root);
	const bundled = await run(
		process.execPath,
		[
			join(import.meta.dirname, "../dist/bin/packall.js"),
			"@acme/old",
			"@acme/new",
			"dep@3.0.0-rc.1",
			"--registry",
			`${origin}/source/`,
			"--layout",
			layout,
			"--out",
			"bundle",
		],
		root,
	);
	expect(bundled).toMatchObject({ status: 0 });
	const [from, to] =
		layout === "flat"
			? ["dep@1.0.0.tgz", "two words.tgz"]
			: ["dep/-/dep-1.0.0.tgz", "dep/-/two words.tgz"];
	await rename(join(out, from), join(out, to));
	const guide = await readFile(join(out, "IMPORT.md"), "utf8");
	const command = /^ {4}(.*npm publish.*)$/mu.exec(guide)?.[1];
	if (command === undefined) throw new Error("Missing npm publish command");
	return {
		command: command.replace("<url>", `${origin}/target/`),
		dir: layout === "flat" ? out : root,
	};
};

const imported = () =>
	[...target.values()]
		.flatMap(({ name, versions }) =>
			Object.keys(versions).map((version) => `${name}@${version}`),
		)
		.toSorted();

beforeEach(() => {
	target.clear();
	refused.clear();
	refuseFirst = false;
});

it.each(["flat", "dir"] as const)(
	"imports every tarball with the %s guide's command, then installs from them alone",
	async (layout) => {
		const { command, dir } = await bundle(layout, `${layout}-whole`);
		const published = await run(bash, ["-c", command], dir);
		expect.soft(published.stderr.match(/^npm error.*/gmu)).toBeNull();
		expect.soft(published.status).toBe(0);
		expect(imported()).toEqual(ids);

		const app = join(cwd, `${layout}-app`);
		await mkdir(app);
		await writeFile(join(app, "package.json"), JSON.stringify({ private: true }));
		const installed = await run(
			"npm",
			["install", "--registry", `${origin}/target/`, "@acme/old", "@acme/new"],
			app,
		);
		expect(installed).toMatchObject({ status: 0 });
		const used = await run(
			process.execPath,
			["-p", 'require("@acme/old") + " " + require("@acme/new")'],
			app,
		);
		expect(used).toEqual({ status: 0, stderr: "", stdout: "1.0.0 2.0.0\n" });
	},
	timeoutMs,
);

it.each(["flat", "dir"] as const)(
	"fails the %s guide's command when the registry refuses the first tarball, and publishes the rest",
	async (layout) => {
		const { command, dir } = await bundle(layout, `${layout}-refused`);
		refuseFirst = true;
		const published = await run(bash, ["-c", command], dir);
		expect.soft(published.status).toBe(1);
		expect.soft(refused.size).toBe(1);
		expect([...imported(), ...refused].toSorted()).toEqual(ids);
	},
	timeoutMs,
);
