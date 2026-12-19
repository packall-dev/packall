import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";

import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as Stream from "effect/Stream";
import { expect } from "vitest";

import { Layout } from "@packall/core";
import type { Host } from "@packall/host";
import { Plugin } from "@packall/plugin";

export const storePlugin = Plugin.make({
	id: "store",
	version: "1",
	description: "Offline store",
	prepareBundle(input) {
		if (input.mode === "bundle") input.stage("extra", new TextEncoder().encode("extra"));
		const pkg = { name: "extra", version: "1" };
		return Effect.succeed({
			registration: input.registration,
			requests: input.requests.map((request) => ({
				...request,
				targets: [{ ...pkg, members: ["extra"] }],
			})),
			groups: [],
			packages: [
				{
					...pkg,
					id: "extra",
					registry: "store",
					reasons: [],
					files: [{ payloadId: "extra", metadata: {} }],
				},
			],
			payloads: [
				{
					id: "extra",
					filename: "extra",
					hashes: [],
					source: { path: "extra" },
					placement: { _tag: "Movable", treePath: "extra", flatName: "extra" },
				},
			],
			supportsManifestV2: false,
			guide: { contents: "Extra data", instructions: "Import extra with store." },
		});
	},
});

async function unpack(archive: string, root: string) {
	const entries = await Effect.runPromise(
		Stream.make(gunzipSync(await readFile(archive))).pipe(
			Stream.pipeThroughChannel(Tar.decode()),
			Stream.mapEffect(({ header, body }) =>
				Effect.map(Stream.runCollect(body), (chunks) => ({
					header,
					bytes: Buffer.concat(chunks),
				})),
			),
			Stream.runCollect,
		),
	);
	await mkdir(root, { recursive: true });
	const documents = entries.filter(
		({ header }) => header.path === "IMPORT.md" || header.path === "bundle-files.json",
	);
	await Promise.all(
		documents.map(({ header, bytes }) => writeFile(join(root, header.path), bytes)),
	);
	return entries.map(({ header }) => header.path);
}

function checkNpm(guide: string, cwd: string, layout: Layout, files: Host.BundleReport["files"]) {
	const tarballs = files.filter((file) => file.registration === "npm");
	const nested = tarballs.length !== files.length;
	expect(guide).toContain(`${tarballs.length} package tarball(s)`);
	if (layout === Layout.Flat) {
		const prefix =
			/\(s=0; for f in (\S*)\*\.tgz; do npm publish --tag bundled --no-provenance --registry <url> "\$f" \|\| s=1; done; exit \$s\)/.exec(
				guide,
			)?.[1];
		expect(tarballs.map((file) => `${prefix}${basename(file.path)}`).toSorted()).toEqual(
			nested
				? ["./npm/peer-lib@1.0.0.tgz"]
				: ["./@acme-kit@1.2.0.tgz", "./peer-lib@1.0.0.tgz"],
		);
	} else {
		const root = layout === Layout.Dir ? "." : "./bundle";
		const tree = nested ? `${root}/npm` : root;
		expect(guide).toContain(`find ${tree} `);
		expect(guide).toContain(`jf rt upload "${tree.replace(/^\.\//, "")}/(**)"`);
	}
	const command = /node -e "([^"]+)"/.exec(guide)?.[1];
	if (!command) throw new Error("Missing npm verification command");
	const output = execFileSync(process.execPath, ["-e", command], { cwd, encoding: "utf8" });
	const verified = files.filter((file) => file.registration !== "store").length;
	expect(output.trim()).toBe(`Files: ${files.length} Verified: ${verified}`);
}

function checkPypi(guide: string, layout: Layout, nested: boolean) {
	const archived = layout === Layout.Single || layout === Layout.PerSpec;
	const root = archived ? "./bundle" : ".";
	expect(guide).toContain("1 PyPI package(s)");
	if (layout === Layout.Flat) {
		expect(guide).toContain(`--find-links ${nested ? "./pypi" : "."} <package>`);
	} else {
		expect(guide).toContain(`--directory ${root}${nested ? "/pypi" : ""} 8000`);
		expect(guide).toContain(
			`<absolute-path>/${archived ? "bundle/" : ""}${nested ? "pypi/" : ""}simple/ <package>`,
		);
	}
	expect(guide).toContain(`\`${root}/bundle-files.json\``);
}

function checkInstructions(
	guide: string,
	cwd: string,
	layout: Layout,
	files: Host.BundleReport["files"],
) {
	const registrations = new Set(files.map((file) => file.registration));
	if (registrations.has("store")) expect(guide).toContain("Import extra with store.");
	if (!registrations.has("npm") && !registrations.has("pypi")) return;
	if (layout === Layout.PerSpec || layout === Layout.Single) {
		expect(guide).toContain("mkdir bundle\n    tar -xzf");
	} else {
		expect(guide).not.toContain("tar -xzf");
		expect(guide).toContain("from the directory containing `IMPORT.md`");
	}
	expect(guide).toContain("files[].verified");
	if (registrations.has("npm")) checkNpm(guide, cwd, layout, files);
	if (registrations.has("pypi")) checkPypi(guide, layout, registrations.size > 1);
}

export async function checkFileGuides(result: Host.BundleReport, layout: Layout, dir: string) {
	const archived = layout === Layout.PerSpec || layout === Layout.Single;
	await Promise.all(
		result.artifacts.map(async (artifact) => {
			const cwd = archived ? join(dir, basename(artifact)) : artifact;
			const root = archived ? join(cwd, "bundle") : cwd;
			const paths = archived
				? await unpack(artifact, root)
				: await readdir(root, { recursive: true });
			const files = result.files.filter(
				(file) => file.archive === (archived ? basename(artifact) : undefined),
			);
			const guide = await readFile(join(root, "IMPORT.md"), "utf8");
			const report: unknown = JSON.parse(
				await readFile(join(root, "bundle-files.json"), "utf8"),
			);
			expect(paths).not.toContain("bundle-manifest.json");
			expect(guide).not.toMatch(
				/bundle-manifest|packages\.length|integrity string|digests|--no-verify/,
			);
			expect(guide).toContain("See bundle-files.json");
			expect(report).toMatchObject({
				files: files.map(({ registration, path }) => ({
					registration,
					path,
					verified: registration !== "store",
				})),
			});
			for (const { path } of files) {
				expect(paths.map((name) => name.replaceAll("\\", "/"))).toContain(path);
			}
			checkInstructions(guide, cwd, layout, files);
		}),
	);
}
