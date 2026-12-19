import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, expect, it } from "vitest";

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
		store(JSON.parse(await text(request)));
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
		timeout: timeoutMs / 3,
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

it(
	"imports every tarball with the guide's npm publish command, then installs from them alone",
	async () => {
		const bundled = await run(process.execPath, [
			join(import.meta.dirname, "../dist/bin/packall.js"),
			"@acme/old",
			"@acme/new",
			"dep@3.0.0-rc.1",
			"--registry",
			`${origin}/source/`,
			"--layout",
			"flat",
			"--out",
			"bundle",
		]);
		expect(bundled).toMatchObject({ status: 0 });

		const bundle = join(cwd, "bundle");
		const guide = await readFile(join(bundle, "IMPORT.md"), "utf8");
		const flags = /npm publish (.*)--registry <url>/.exec(guide)?.[1];
		if (flags === undefined) throw new Error("Missing npm publish command");
		const files = (await readdir(bundle)).filter((name) => name.endsWith(".tgz"));
		// Highest version first, the order in which npm would refuse the lower one.
		for (const file of files.toSorted().toReversed()) {
			// oxlint-disable-next-line no-await-in-loop -- Each publish is judged against the last.
			const published = await run(
				"npm",
				[
					"publish",
					...flags.split(" ").filter(Boolean),
					"--registry",
					`${origin}/target/`,
					`./${file}`,
				],
				bundle,
			);
			expect.soft(published.stderr.match(/^npm error.*/gmu), file).toBeNull();
			expect.soft(published.status, file).toBe(0);
		}
		const imported = [...target.values()].flatMap(({ name, versions }) =>
			Object.keys(versions).map((version) => `${name}@${version}`),
		);
		expect(imported.toSorted()).toEqual(ids);

		source.clear();
		const app = join(cwd, "app");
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
