import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

import { staticClient } from "fumadocs-core/search/client/orama-static";

import {
	SEMVER_RE,
	defaultEdition,
	docsScope,
	legacyDocsPaths,
	resolveLegacyOrPackagePath,
	versionAnchor,
} from "../src/features/docs/versions.ts";

const docs = new URL("../content/docs/", import.meta.url);
const output = new URL("../.output/public/", import.meta.url);

assert(
	!readdirSync(docs, { withFileTypes: true }).some(
		(entry) => entry.isDirectory() && (entry.name === "main" || /^\d/.test(entry.name)),
	),
	"Global or main documentation edition",
);

const packageDirs = readdirSync(docs, { withFileTypes: true })
	.filter((entry) => {
		if (!entry.isDirectory()) return false;
		const meta = new URL(`${entry.name}/meta.json`, docs);
		return existsSync(meta) && JSON.parse(readFileSync(meta, "utf8")).root === "package";
	})
	.map((entry) => entry.name);

assert(packageDirs.length > 0, "Expected at least one package docs root");
const packageSlugs = new Set(packageDirs);

const packages = {};
for (const pkg of packageDirs) {
	assert(
		existsSync(new URL(`${pkg}/changelog.mdx`, docs)),
		`Missing shared package changelog: ${pkg}/changelog.mdx`,
	);
	assert(
		!existsSync(new URL(`${pkg}/index.mdx`, docs)),
		`Unexpected obsolete package index stub: ${pkg}/index.mdx`,
	);

	const versionDir = new URL(`${pkg}/versions/`, docs);
	assert(existsSync(versionDir), `Missing versions container: ${pkg}/versions`);
	const versions = readdirSync(versionDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
	assert(versions.length > 0, `No versions found for ${pkg}`);

	for (const version of versions) {
		assert(
			version === "next" || SEMVER_RE.test(version),
			`Invalid package edition: ${pkg}/${version}`,
		);
		assert.equal(
			JSON.parse(readFileSync(new URL(`${pkg}/versions/${version}/meta.json`, docs), "utf8"))
				.root,
			"version",
		);
	}

	const picked = defaultEdition(versions);
	assert(picked && SEMVER_RE.test(picked), `Default must be a released semver: ${pkg}`);
	packages[pkg] = {
		default: picked,
		versions,
		released: versions.filter((version) => SEMVER_RE.test(version)),
	};
}

const defaults = Object.fromEntries(
	Object.entries(packages).map(([pkg, info]) => [pkg, info.default]),
);

const pages = readdirSync(docs, { recursive: true }).filter((file) => /\.mdx?$/.test(file));
const paths = pages.map((file) =>
	`/docs/${file
		.replaceAll("\\", "/")
		.replace(/\.mdx?$/, "")
		.replace(/(?:^|\/)index$/, "")}`.replace(/\/$/, ""),
);

for (const path of [...paths, ...legacyDocsPaths, ...packageDirs.map((pkg) => `/docs/${pkg}`)]) {
	assert(
		existsSync(new URL(`${path.slice(1)}/index.html`, output)),
		`Missing prerender: ${path}`,
	);
	assert(!path.split("/").includes("main"), `Working main edition: ${path}`);
}

function stripCode(text) {
	return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
}

function assertValidCrossPackageNext(file, rawHref, ownerPkg) {
	const cleanPath = rawHref.replace(/[?#].*$/, "").replace(/\/+$/, "");
	const scope = docsScope(cleanPath, packageSlugs);
	if (scope.kind === "general" || scope.pkg === ownerPkg) return;
	const allowed = new Set([`/docs/${scope.pkg}/changelog`, `/docs/${scope.pkg}/versions/next`]);
	assert(
		allowed.has(cleanPath) || cleanPath.startsWith(`/docs/${scope.pkg}/versions/next/`),
		`Cross-package link in ${file} must target versions/next or changelog, got ${rawHref}`,
	);
}

for (const file of pages) {
	const normalizedFile = file.replaceAll("\\", "/");
	const nextOwner = /^([^/]+)\/versions\/next\//.exec(normalizedFile)?.[1];
	const raw = readFileSync(new URL(normalizedFile, docs), "utf8");
	const stripped = stripCode(raw);
	for (const match of stripped.matchAll(
		/(?:\]\(\s*|\bhref=["'])(\/docs(?:\/[\w./-]*)?(?:\?[^"')\s#]*)?(?:#[^"')\s]*)?)/g,
	)) {
		if (nextOwner) assertValidCrossPackageNext(normalizedFile, match[1], nextOwner);
		const target = resolveLegacyOrPackagePath(match[1], defaults);
		const targetPath = (target.split(/[?#]/)[0] ?? target).replace(/\/+$/, "");
		assert(
			existsSync(new URL(`${targetPath.slice(1)}/index.html`, output)),
			`Broken documentation link in ${normalizedFile}: ${targetPath}`,
		);
	}
}

for (const path of paths) {
	const html = readFileSync(new URL(`${path.slice(1)}/index.html`, output), "utf8");
	assert.equal(
		/<a\b[^>]*href="\/docs"[^>]*>(?:(?!<\/a>)[\s\S])*General docs/.test(html),
		docsScope(path, packageSlugs).kind !== "general",
		`General docs link must appear exactly in package scopes: ${path}`,
	);
	assert(
		/<a\b(?=[^>]*href="\/docs")(?=[^>]*data-active="true")(?=[^>]*aria-current="page")[^>]*>/.test(
			html,
		),
		`Docs navigation must stay active: ${path}`,
	);
}

for (const [pkg, info] of Object.entries(packages)) {
	const defaultHtml = readFileSync(
		new URL(`docs/${pkg}/versions/${info.default}/index.html`, output),
		"utf8",
	);
	const buttons = [...defaultHtml.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(
		(match) => match[0],
	);
	assert(
		buttons.some((button) => button.replace(/<[^>]*>/g, "").trim() === `@packall/${pkg}`),
		`Missing native package dropdown: ${pkg}/${info.default}`,
	);
	assert(
		buttons.some((button) => button.replace(/<[^>]*>/g, "").trim() === info.default),
		`Missing native version dropdown: ${pkg}/${info.default}`,
	);

	const changelogHtml = readFileSync(new URL(`docs/${pkg}/changelog/index.html`, output), "utf8");
	const changelogButtons = [...changelogHtml.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(
		(match) => match[0],
	);
	assert(
		changelogButtons.some(
			(button) => button.replace(/<[^>]*>/g, "").trim() === `@packall/${pkg}`,
		),
		`Missing native package dropdown on changelog: ${pkg}`,
	);
	assert(
		!/<button\b[^>]*>\s*(?:\d+\.\d+\.\d+|Next)\s*<\/button>/.test(changelogHtml),
		`Package changelog must not render a version selector button: ${pkg}`,
	);
	for (const version of info.released) {
		assert(
			changelogHtml.includes(`id="${versionAnchor(version)}"`),
			`Missing changelog anchor #${versionAnchor(version)} for ${pkg}@${version}`,
		);
	}
}

assert(
	!readdirSync(output, { recursive: true }).some((file) =>
		/(?:^|[\\/])docs[\\/].*(?:^|[\\/])main(?:[\\/]|$)/.test(file),
	),
	"Stale main docs output",
);

const apiHtml = readFileSync(new URL("docs/api/index.html", output), "utf8");
assert(
	/<a\b[^>]*href="\/docs"[^>]*>(?:(?!<\/a>)[\s\S])*General docs/.test(apiHtml),
	"Deferred /docs/api must render in owning package layout",
);
assert(
	new RegExp(
		`<link\\b(?=[^>]*rel="canonical")(?=[^>]*href="[^"]*/docs/core/versions/${packages.core.default}/integration")[^>]*>`,
	).test(apiHtml),
	"Deferred /docs/api must emit canonical link for core integration page",
);

const general = readFileSync(new URL("docs/index.html", output), "utf8");
assert(general.includes("Introduction"), "General introduction missing");
for (const [pkg, info] of Object.entries(packages)) {
	assert(
		general.includes(`href="/docs/${pkg}/versions/${info.default}"`),
		`General sidebar must link straight to default edition: ${pkg}`,
	);
	assert(
		general.includes(`/docs/${pkg}/changelog`),
		`General sidebar missing package changelog link: ${pkg}`,
	);
}
assert(
	general.includes('href="/docs/changelog"'),
	"General sidebar missing website changelog link",
);
assert(
	!/<button\b[^>]*>\s*(?:\d+\.\d+\.\d+|Next)\s*<\/button>/.test(general),
	"General docs have a version selector",
);
assert(!general.includes("[grid-area:tabs]"), "General docs must not render top LayoutTabs bar");

const websiteChangelogHtml = readFileSync(new URL("docs/changelog/index.html", output), "utf8");
assert(websiteChangelogHtml.includes('id="043"'), "Missing website changelog anchor #043");
assert(
	!/<button\b[^>]*>\s*(?:\d+\.\d+\.\d+|Next)\s*<\/button>/.test(websiteChangelogHtml),
	"Website changelog must not render a version selector button",
);

const index = readFileSync(new URL("api/search", output), "utf8");
for (const pkg of packageDirs) {
	assert(
		!index.includes(`"url":"/docs/${pkg}"`),
		`Bare package stub URL leaked into search index: /docs/${pkg}`,
	);
}

globalThis.fetch = async () =>
	new Response(index, { headers: { "Content-Type": "application/json" } });

const generalResults = await staticClient({
	from: "https://docs.test/general",
	tag: "general",
}).search("restricted network");
const introHit = generalResults.find((result) => result.type === "page" && result.url === "/docs");
assert(introHit, "General search missing introduction");
assert.deepEqual(introHit.breadcrumbs, ["General"], "General search intro missing breadcrumbs");
assert(
	generalResults.every((result) => docsScope(result.url, packageSlugs).kind === "general"),
	"Package results leaked into general search",
);

const websiteChangelogResults = await staticClient({
	from: "https://docs.test/general-changelog",
	tag: "general",
}).search("0.4.3");
const websiteChangelogHit = websiteChangelogResults.find(
	(result) => result.type === "page" && result.url === "/docs/changelog",
);
assert(websiteChangelogHit, "General search missing website changelog");
assert.deepEqual(
	websiteChangelogHit.breadcrumbs,
	["General"],
	"Website changelog search hit missing General breadcrumb",
);

const latestResults = await staticClient({
	from: "https://docs.test/latest",
	tag: "latest",
}).search("restricted network");
const latestIntroHit = latestResults.find(
	(result) => result.type === "page" && result.url === "/docs",
);
assert(latestIntroHit, "Latest search missing introduction");
assert.deepEqual(
	latestIntroHit.breadcrumbs,
	["General"],
	"Latest search intro missing breadcrumbs",
);

const latestCliResults = await staticClient({
	from: "https://docs.test/latest-cli",
	tag: "latest",
}).search("Options");
const latestCliOptionsHit = latestCliResults.find(
	(result) =>
		result.type === "page" &&
		result.url === `/docs/cli/versions/${packages.cli.default}/reference/cli`,
);
assert(latestCliOptionsHit, "Latest search missing CLI default options reference");
assert(
	latestCliResults.every((result) => !result.url.includes("/versions/next")),
	"Unreleased next edition leaked into latest search",
);

const allResults = await staticClient({ from: "https://docs.test/all" }).search("0.6.0");
const allCliChangelogHit = allResults.find(
	(result) => result.type === "page" && result.url === "/docs/cli/changelog",
);
assert(allCliChangelogHit, "Unfiltered search missing CLI changelog");
assert.deepEqual(
	allCliChangelogHit.breadcrumbs,
	["@packall/cli"],
	"Unfiltered changelog search hit missing package breadcrumb",
);
const allCliOverviewHit = allResults.find(
	(result) =>
		result.type === "page" && result.url === `/docs/cli/versions/${packages.cli.default}`,
);
assert(allCliOverviewHit, "Unfiltered search missing CLI default overview");
assert.deepEqual(
	allCliOverviewHit.breadcrumbs,
	["@packall/cli", packages.cli.default],
	"Unfiltered overview search hit missing package and version breadcrumbs",
);

function assertEditionBreadcrumbs(result, pkg, version) {
	const versionLabel = version === "next" ? "Next" : version;
	assert.deepEqual(
		result.breadcrumbs?.slice(0, 2),
		[`@packall/${pkg}`, versionLabel],
		`Missing scope breadcrumbs on ${result.url}`,
	);
}

function isInEdition(urlPath, pkg, version) {
	const editionPrefix = `/docs/${pkg}/versions/${version}`;
	return urlPath === editionPrefix || urlPath.startsWith(`${editionPrefix}/`);
}

function verifyVersionHit(result, pkg, version) {
	const [urlPath] = result.url.split("#");
	const inEdition = isInEdition(urlPath, pkg, version);
	assert(
		inEdition || urlPath === `/docs/${pkg}/changelog`,
		`Cross-package or wrong-version search result: ${pkg}/${version}`,
	);
	if (result.type === "page" && inEdition) assertEditionBreadcrumbs(result, pkg, version);
}

async function verifyVersionSearch({ pkg, version }) {
	const tag = `${pkg}/${version}`;
	const results = await staticClient({ from: `https://docs.test/${tag}`, tag }).search(
		pkg === "cli" ? "Options" : pkg,
	);
	assert(results.length > 0, `Empty search: ${tag}`);
	for (const result of results) verifyVersionHit(result, pkg, version);
}

async function verifyChangelogSearch(pkg) {
	const results = await staticClient({ from: `https://docs.test/${pkg}`, tag: pkg }).search(
		"Changelog",
	);
	const changelogHit = results.find(
		(result) =>
			result.type === "page" &&
			(result.url.split("#")[0] ?? result.url) === `/docs/${pkg}/changelog`,
	);
	assert(changelogHit, `Package tag search missing changelog: ${pkg}`);
	assert.deepEqual(
		changelogHit.breadcrumbs,
		[`@packall/${pkg}`],
		`Package changelog search hit missing package breadcrumb: ${pkg}`,
	);
}

async function verifyPackageVersionHits(pkg) {
	const results = await staticClient({ from: `https://docs.test/${pkg}-pkg`, tag: pkg }).search(
		pkg === "cli" ? "Options" : pkg,
	);
	assert(
		results.some((result) => result.url.startsWith(`/docs/${pkg}/versions/`)),
		`Package tag search missing versioned pages: ${pkg}`,
	);
	assert(
		results.every((result) => {
			const scope = docsScope(result.url, packageSlugs);
			return scope.kind !== "general" && scope.pkg === pkg;
		}),
		`Cross-package or general hit leaked into package tag search: ${pkg}`,
	);
}

const queries = Object.entries(packages).flatMap(([pkg, info]) =>
	info.versions.map((version) => ({ pkg, version })),
);
await Promise.all(queries.map(verifyVersionSearch));
await Promise.all(packageDirs.map(verifyChangelogSearch));
await Promise.all(packageDirs.map(verifyPackageVersionHits));

console.log(
	`Verified ${pages.length} pages, ${legacyDocsPaths.length} legacy paths and ${queries.length} independent package search contexts.`,
);
