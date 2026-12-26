import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "playwright-core";

const root = import.meta.dirname;
const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		out: { type: "string" },
		// Seconds to save as stills in place of the film: `--stills 1,4.5,9`.
		stills: { type: "string" },
	},
});
const [name] = positionals;
if (name === undefined) {
	throw new Error("Name a film: pnpm run render the-wedding");
}
const out = resolve(values.out ?? join(root, "out", name));

const TYPES = {
	".html": "text/html",
	".mjs": "text/javascript",
	".js": "text/javascript",
	".woff2": "font/woff2",
};

let film;
const server = createServer(async (request, response) => {
	if (request.method === "POST") {
		film = Buffer.concat(await Array.fromAsync(request));
		response.end();
		return;
	}
	const { pathname } = new URL(request.url, "http://localhost");
	const file = join(root, normalize(pathname === "/" ? "/index.html" : pathname));
	try {
		const body = await readFile(file);
		response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "text/plain" }).end(body);
	} catch {
		// Chrome asks for a favicon, and a 404 would count as a page error.
		response.writeHead(pathname === "/favicon.ico" ? 204 : 404).end();
	}
});
await new Promise((ready) => {
	server.listen(0, "127.0.0.1", ready);
});

const browser = await chromium.launch({
	channel: "chrome",
	args: ["--ignore-gpu-blocklist", "--enable-gpu"],
});
try {
	const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
	const problems = [];
	page.on("pageerror", (error) => problems.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") {
			problems.push(message.text());
		}
	});
	await page.goto(`http://127.0.0.1:${server.address().port}/?film=${name}`);
	try {
		await page.waitForFunction(() => window.film !== undefined, undefined, { timeout: 30_000 });
	} catch (cause) {
		throw new Error(`The page did not start.\n${problems.join("\n")}`, { cause });
	}
	await mkdir(out, { recursive: true });
	await (values.stills === undefined ? saveFilm(page) : saveStills(page));
	if (problems.length > 0) {
		throw new Error(problems.join("\n"));
	}
} finally {
	await browser.close();
	server.close();
}

async function saveFilm(page) {
	const started = Date.now();
	const { fps, frames } = await page.evaluate(async () => {
		await window.film.encode();
		return { fps: window.film.fps, frames: window.film.frames };
	});
	const file = join(out, `${name}.mp4`);
	await writeFile(file, film);
	const seconds = Math.round((Date.now() - started) / 1000);
	process.stdout.write(`${file}: ${frames} frames at ${fps} fps, rendered in ${seconds}s\n`);
}

async function saveStills(page) {
	const seconds = values.stills.split(",").map(Number);
	const images = await page.evaluate((wanted) => window.film.stills(wanted), seconds);
	const names = seconds.map((second) => `still-${second.toFixed(2).padStart(5, "0")}.jpg`);
	for (const [index, file] of [...names, "contact-sheet.jpg"].entries()) {
		// oxlint-disable-next-line no-await-in-loop -- the files are small and few
		await writeFile(join(out, file), Buffer.from(images[index].split(",")[1], "base64"));
	}
}
