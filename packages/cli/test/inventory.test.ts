import { createHash } from "node:crypto";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { expect, it } from "vitest";

import {
	defaultBundleOptions,
	HashEncoding,
	layerRegistries,
	makeEcosystems,
	parseSpecs,
	Registry,
} from "@packall/core";
import { NpmEcosystem, parsePackument } from "@packall/npm";
import { parseProjectPage, parsePythonTargets, PypiEcosystem } from "@packall/pypi";
import { defined } from "../../core/test/defined.js";
import { makeFakeRegistry } from "../../core/test/fake-registry.js";
import { stageInventories } from "../../core/test/stage-inventories.js";

const ecosystems = makeEcosystems(new NpmEcosystem(), [
	new PypiEcosystem({ python: Result.getOrThrow(parsePythonTargets(["cp312", "cp313"])) }),
]);
const mirror = "https://mirror.example/";
const index = "https://index.example/simple/";
const sri = createHash("sha512").update("tarball").digest("base64");
const dist = {
	tarball: "https://user:password@cdn.example/download",
	integrity: `sha256-other sha512-${sri}`,
	shasum: createHash("sha1").update("tarball").digest("hex"),
};
const wheels = [
	{ filename: "demo-1.0-cp312-cp312-win_amd64.whl", content: "one" },
	{ filename: "demo-1.0-cp313-cp313-win_amd64.whl", content: "second" },
] as const;
const files = wheels.map(({ filename, content }) => ({
	filename,
	url: `https://files.example/${filename}`,
	size: 100,
	hashes: { sha256: createHash("sha256").update(content).digest("hex").toUpperCase() },
}));

const run = async (
	wheelHashes: ReadonlyArray<Readonly<Record<string, string>>>,
	verifyIntegrity: boolean,
) => {
	const npm = makeFakeRegistry(
		{ ms: { "2.1.3": { content: "tarball" } } },
		{ registryUrl: mirror },
	);
	const pypi = makeFakeRegistry({ demo: { "1.0": { files: wheels } } }, { registryUrl: index });
	const packument = defined(parsePackument("ms", { versions: { "2.1.3": { dist } } }));
	const page = parseProjectPage(
		{
			meta: { "api-version": "1.1" },
			name: "demo",
			files: files.map((file, i) => ({ ...file, hashes: wheelHashes[i] })),
		},
		`${index}demo/`,
	);
	if (page._tag !== "Read") throw new Error(page._tag);
	const registries = layerRegistries({
		npm: Layer.succeed(Registry)({
			...npm.service,
			packument: () => Effect.succeed(packument),
		}),
		pypi: Layer.succeed(Registry)({
			...pypi.service,
			packument: () => Effect.succeed(page.packument),
		}),
	});
	const { specs, errors } = parseSpecs(["ms@2.1.3", "pypi:demo==1.0", "ms@2.1.3"], ecosystems);
	expect(errors).toEqual([]);
	const result = await Effect.runPromise(
		stageInventories(specs, {
			...defaultBundleOptions,
			ecosystems,
			outDir: "out",
			verifyIntegrity,
		}).pipe(Effect.provide(registries)),
	);
	return { ...result, npm: npm.log, pypi: pypi.log };
};

it("joins two requests for one npm tarball and one request for two PyPI wheels to staged files", async () => {
	const { plans, staged, report, npm, pypi } = await run(
		files.map((file) => file.hashes),
		true,
	);
	expect.soft(plans.map((plan) => plan.registration)).toEqual(["npm", "pypi"]);
	expect.soft(plans.flatMap((plan) => plan.payloads)).toHaveLength(3);
	expect.soft(plans[1]?.payloads[0]).not.toHaveProperty("staged");
	expect.soft(npm.served).toEqual([`${mirror} ms@2.1.3`]);
	expect.soft(pypi.served).toEqual([`${index} demo@1.0`, `${index} demo@1.0`]);
	const js = defined(staged[0]);
	const python = defined(staged[1]);
	const target = { name: "ms", version: "2.1.3", members: ["npm:ms@2.1.3"] };
	expect.soft(js.requests).toMatchObject([
		{ id: 0, spec: "ms@2.1.3", targets: [target] },
		{ id: 2, spec: "ms@2.1.3", targets: [target] },
	]);
	expect.soft(js.packages).toMatchObject([
		{
			id: "npm:ms@2.1.3",
			registry: mirror,
			reasons: [{ _tag: "Root", spec: "ms@2.1.3" }],
			files: [
				{
					payloadId: js.payloads[0]?.id,
					metadata: { integrity: dist.integrity, shasum: dist.shasum },
				},
			],
		},
	]);
	const strongest = { algorithm: "sha512", digest: sri, encoding: HashEncoding.Base64 };
	expect.soft(js.payloads).toMatchObject([
		{
			source: { url: dist.tarball },
			hashes: [
				{ algorithm: "sha256", digest: "other", encoding: HashEncoding.Base64 },
				strongest,
			],
			placement: { treePath: "ms/-/ms-2.1.3.tgz", flatName: "ms@2.1.3.tgz" },
			staged: {
				path: "stage/npm/ms/-/ms-2.1.3.tgz",
				bytes: 7,
				verification: { _tag: "Verified", expected: strongest, computed: strongest },
			},
		},
	]);
	const environments = ["CPython 3.13", "CPython 3.12"];
	expect.soft(python.requests).toMatchObject([
		{
			id: 1,
			spec: "pypi:demo==1.0",
			environments,
			targets: [{ name: "demo", version: "1.0", members: ["pypi:demo@1.0"] }],
		},
	]);
	expect
		.soft(python.packages)
		.toMatchObject([{ id: "pypi:demo@1.0", registry: index, environments }]);
	const references = defined(python.packages[0]).files;
	expect
		.soft(references.map((file) => file.payloadId))
		.toEqual(python.payloads.map((payload) => payload.id));
	expect
		.soft(references.map((file) => file.metadata.tags))
		.toEqual([["cp312-cp312-win_amd64"], ["cp313-cp313-win_amd64"]]);
	expect.soft(report.staged.size).toBe(3);
	expect.soft(report.sizes.get("pypi:demo@1.0")).toEqual([3, 6]);
	for (const [i, { filename, url, hashes }] of files.entries()) {
		const hash = { algorithm: "sha256", digest: hashes.sha256, encoding: HashEncoding.Hex };
		expect.soft(references[i]?.metadata.hashes).toEqual(hashes);
		expect.soft(python.payloads[i]).toMatchObject({
			source: { url },
			advertisedBytes: 100,
			hashes: [hash],
			placement: { treePath: `simple/demo/${filename}`, flatName: filename },
			staged: {
				path: `stage/pypi/simple/demo/${filename}`,
				bytes: i === 0 ? 3 : 6,
				verification: {
					_tag: "Verified",
					expected: hash,
					computed: { ...hash, digest: hash.digest.toLowerCase() },
				},
			},
		});
	}
});

it.each([true, false])(
	"keeps missing and unsupported hashes distinct from verification policy (verify=%s)",
	async (verifyIntegrity) => {
		const { staged, report } = await run([{}, { md5: "abc" }], verifyIntegrity);
		const payloads = defined(staged[1]).payloads;
		expect
			.soft(payloads.map((file) => file.hashes))
			.toEqual([[], [{ algorithm: "md5", digest: "abc", encoding: HashEncoding.Hex }]]);
		expect
			.soft(
				staged.flatMap((inventory) =>
					inventory.payloads.map((file) => file.staged.verification._tag),
				),
			)
			.toEqual(
				verifyIntegrity
					? ["Verified", "Unverifiable", "Unverifiable"]
					: ["Skipped", "Skipped", "Skipped"],
			);
		expect.soft(report.unverified).toEqual(["pypi:demo@1.0"]);
		expect(report.unverifiedFiles.get("pypi:demo@1.0")).toBe(2);
	},
);
