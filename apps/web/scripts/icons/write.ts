import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";

export async function writeImages(directory: URL, files: ReadonlyMap<string, string>) {
	await mkdir(directory, { recursive: true });
	const stale = (await readdir(directory)).filter(
		(name) => /^[a-f0-9]{64}\.svg$/.test(name) && !files.has(name),
	);
	await Promise.all(stale.map((name) => unlink(new URL(name, directory))));
	await Promise.all([...files].map(([name, svg]) => writeFile(new URL(name, directory), svg)));
}
