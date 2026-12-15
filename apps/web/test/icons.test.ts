import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, it } from "vitest";

import approvals from "../scripts/icons/approvals.json";
import { fingerprint, requestedIds, selectIcons } from "../scripts/icons/catalog";
import catalog from "../scripts/icons/catalog.json";
import { extract } from "../scripts/icons/extract";
import { displays } from "../scripts/icons/registrations";
import { writeImages } from "../scripts/icons/write";

const second = {
	prefix: "sample",
	width: 20,
	height: 16,
	info: {
		name: "Sample collection",
		author: { name: "Sample author" },
		license: { title: "Sample terms" },
	},
	icons: { box: { body: '<path d="M0 0h10v10z"/>' }, unused: { body: "unused" } },
	aliases: { parcel: { parent: "box", rotate: 1 } },
};

it("selects only distinct registered artwork and no plugin code or catalog bodies", () => {
	const ids = requestedIds({ ...displays, alias: displays.pypi, empty: undefined });
	expect(ids).toEqual(["logos:python"]);
	const { images, files, warnings, notices } = selectIcons(displays, catalog, approvals);
	expect(warnings).toEqual([]);
	expect(Object.keys(images)).toEqual(ids);
	expect(files.size).toBe(1);
	expect(JSON.stringify({ displays, images })).not.toMatch(/svg xmlns|github|base64/);
	expect(notices).toContain("Python Software Foundation");
	expect(notices).toContain("npm is a registered trademark");
});

it("links to the static notices with a native anchor so the docs router skips it", async () => {
	const guide = new URL("../content/docs/plugin/versions/next/index.mdx", import.meta.url);
	expect(await readFile(guide, "utf8")).toMatch(/<a\s+href="\/third-party-notices\.txt">/);
});

it("binds the XLink namespace only for artwork that uses it", () => {
	const body = '<defs><path id="a" d="M0 0h10v10z"/></defs><use xlink:href="#a"/>';
	const icons = { ...second.icons, referenced: { body } };
	const result = extract({ ...second, icons }, "fixture", ["sample:referenced", "sample:box"]);
	expect(result["sample:referenced"]?.svg).toBe(
		`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 20 16">${body}</svg>`,
	);
	expect(result["sample:box"]?.svg).not.toContain("xmlns:xlink");
});

it("drops missing, unapproved and changed artwork and credits", () => {
	const python = catalog["logos:python"];
	for (const changed of [
		{ ...python, svg: "<svg onload='alert(1)'/>" },
		{ ...python, svg: '<svg><use xlink:href="https://example.org/icon.svg"/></svg>' },
		{ ...python, license: "changed" },
	]) {
		const selected = selectIcons(displays, { "logos:python": changed }, approvals);
		expect(selected.images).toEqual({});
		expect(selected.files.size).toBe(0);
		expect(selected.notices).not.toContain("Python");
		expect(selected.warnings[0]).toMatch(/Unapproved logos:python.*approvals.json/);
	}
	expect(selectIcons(displays, catalog, {}).warnings[0]).toMatch(/Unapproved logos:python/);
	expect(selectIcons(displays, {}, approvals).warnings[0]).toMatch(
		/Missing logos:python.*icons:sync/,
	);
});

it("adds another collection and removes its artifacts and notices when registrations change", async () => {
	const added = { ...displays, a: { icon: "sample:parcel" }, b: { icon: "sample:box" } } as const;
	const extra = extract(second, "fixture", requestedIds(added));
	expect(Object.keys(extra)).toEqual(["sample:box", "sample:parcel"]);
	expect(extra["sample:parcel"]?.svg).toContain('viewBox="0 0 16 20"');
	const reviewed = Object.fromEntries(
		Object.entries(extra).map(([id, artwork]) => [
			id,
			{ sha256: fingerprint(id, artwork), notice: "Full license text" },
		]),
	);
	const select = (registrations: typeof displays) =>
		selectIcons(registrations, { ...catalog, ...extra }, { ...approvals, ...reviewed });
	const before = select(added);
	expect(before.files.size).toBe(3);
	expect(before.notices.match(/Sample author/g)).toHaveLength(1);
	expect(before.notices.match(/Full license text/g)).toHaveLength(1);
	const after = select(displays);
	expect(after.notices).not.toMatch(/Sample|Full license/);
	const directory = await mkdtemp(join(tmpdir(), "packall-icons-"));
	try {
		const target = pathToFileURL(directory + "/");
		await writeImages(target, before.files);
		expect(await readdir(target)).toHaveLength(3);
		await writeImages(target, after.files);
		expect(await readdir(target)).toEqual([...after.files.keys()]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
