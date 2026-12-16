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

function checkNpm(guide: string, cwd: string, flat: boolean, nested: boolean) {
	expect(guide).toContain("1 package tarball(s)");
	expect(guide).toContain(
		flat ? `for f in ${nested ? "npm/" : ""}*.tgz` : `find ./bundle${nested ? "/npm" : ""} `,
	);
	const command = /node -e "([^"]+)"/.exec(guide)?.[1];
	if (!command) throw new Error("Missing npm verification command");
	expect(command).toContain(flat ? "./bundle-files.json" : "./bundle/bundle-files.json");
	const output = execFileSync(process.execPath, ["-e", command], { cwd, encoding: "utf8" });
	expect(output.trim()).toBe(nested ? "Files: 3 Verified: 2" : "Files: 1 Verified: 1");
}

function checkPypi(guide: string, flat: boolean, nested: boolean) {
	expect(guide).toContain("1 PyPI package(s)");
	expect(guide).toContain(
		flat
			? `--find-links ${nested ? "./pypi" : "."} <package>`
			: `/bundle/${nested ? "pypi/" : ""}simple/ <package>`,
	);
	expect(guide).toContain(flat ? "`./bundle-files.json`" : "`./bundle/bundle-files.json`");
}

export async function checkFileGuides(result: Host.BundleReport, layout: Layout, dir: string) {
	const archived = layout === Layout.PerSpec || layout === Layout.Single;
	const flat = layout === Layout.Flat;
	await Promise.all(
		result.artifacts.map(async (artifact) => {
			const cwd = archived ? join(dir, basename(artifact)) : dir;
			const root = join(cwd, "bundle");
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
			const nested = files.length > 1;
			for (const { registration, path } of files) {
				expect(paths.map((name) => name.replaceAll("\\", "/"))).toContain(path);
				if (registration === "store") {
					expect(guide).toContain("Import extra with store.");
					continue;
				}
				expect(guide.includes("mkdir bundle\n    tar -xzf")).toBe(archived);
				if (!archived) expect(guide).not.toContain("tar -xzf");
				expect(guide).toContain("files[].verified");
				if (registration === "npm") checkNpm(guide, flat ? root : cwd, flat, nested);
				else checkPypi(guide, flat, nested);
			}
		}),
	);
}
