import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

/** The media type of a PEP 691 JSON page. */
export const SIMPLE_JSON = "application/vnd.pypi.simple.v1+json";

/** PEP 691's alias for the newest JSON version, which an index serves as `SIMPLE_JSON`. */
const SIMPLE_LATEST = "application/vnd.pypi.simple.latest+json";

/** The media type of a PEP 503 HTML page. */
const SIMPLE_HTML = "application/vnd.pypi.simple.v1+html";

/** One project as an index serves it. */
export type Project = {
	/** Its page, served byte for byte: PEP 691 JSON, or PEP 503 HTML where `name` is given. */
	readonly page: string;
	/** The project's name, for an HTML page, which does not carry one. */
	readonly name?: string;
	/** Bytes by name: distribution files, and `<filename>.metadata` sidecars. */
	readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
};

export type FakeIndexOptions = {
	/** Where the pages are served from, ending in `/`. Defaults to `https://pypi.test/simple/`. */
	readonly indexUrl?: string;
};

/** The part of a page the fake reads to know which URLs it serves. */
const PageSchema = Schema.Struct({
	name: Schema.String,
	files: Schema.Array(
		Schema.Struct({
			filename: Schema.String,
			url: Schema.String,
			"core-metadata": Schema.optionalKey(
				Schema.Union([Schema.Boolean, Schema.Record(Schema.String, Schema.String)]),
			),
		}),
	),
});

const decodePage = Schema.decodeUnknownSync(Schema.fromJsonString(PageSchema));

/** The media types an `Accept` header names, without their parameters. */
const accepted = (accept: string | undefined): ReadonlyArray<string> =>
	(accept ?? "").split(",").map((type) => type.split(";")[0]?.trim() ?? "");

const ANCHOR_RE = /<a\s[^>]*>/gi;

/**
 * The files an HTML page links to, each with its URL read against `pageUrl`
 * and whether it reports a sidecar, in the shape `PageSchema` reads.
 */
const htmlFiles = (page: string, pageUrl: string) =>
	[...page.matchAll(ANCHOR_RE)].flatMap(([anchor]) => {
		const [, href] = /\shref="([^"]*)"/.exec(anchor) ?? [];
		if (href === undefined) return [];
		const url = new URL(href, pageUrl);
		url.hash = "";
		const [, sidecar] = /\sdata-(?:core|dist-info)-metadata="([^"]*)"/.exec(anchor) ?? [];
		return [
			{
				filename: decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1)),
				url: url.href,
				"core-metadata": sidecar !== undefined && sidecar !== "false",
			},
		];
	});

/**
 * The page and its media type for a request that accepts `types`, or
 * `undefined` where it accepts none the index serves the page as: JSON as
 * `SIMPLE_JSON`, and HTML as `SIMPLE_HTML`, or as `text/html` to a request
 * that names only that, as pypi.org answers.
 */
const negotiate = (
	page: string,
	isHtml: boolean,
	types: ReadonlyArray<string>,
): Response | undefined => {
	const type = isHtml
		? [SIMPLE_HTML, "text/html"].find((each) => types.includes(each))
		: types.some((each) => [SIMPLE_JSON, SIMPLE_LATEST].includes(each))
			? SIMPLE_JSON
			: undefined;
	return type === undefined
		? undefined
		: new Response(page, { headers: { "content-type": type } });
};

/** PEP 503's normalized name: runs of `-`, `_` and `.` become one `-`, lowercased. */
const normalize = (name: string): string => name.replace(/[-_.]+/g, "-").toLowerCase();

/**
 * An in-memory Simple API index, as an `HttpClient`, plus the log of every URL
 * it was asked for, with its `Range`. Nothing reaches the network.
 *
 * It serves each project's page at `<indexUrl><normalized name>/`, and answers
 * 406 to a request whose `Accept` names no type the page is served as. It serves a
 * file's PEP 658 `.metadata` sidecar where the page reports one, and a file's
 * bytes whole or as one byte range: 206 with `Content-Range`, and 416 past the
 * end or for a suffix longer than the file, as files.pythonhosted.org answers.
 * A URL no page lists is a 404, and a method other than GET a 405. A URL a page
 * lists whose bytes `projects` does not hold is a defect.
 */
export const makeFakeIndex = (
	projects: ReadonlyArray<Project>,
	options: FakeIndexOptions = {},
): { readonly client: HttpClient.HttpClient; readonly log: ReadonlyArray<string> } => {
	const indexUrl = options.indexUrl ?? "https://pypi.test/simple/";
	const pages = new Map<string, { readonly page: string; readonly isHtml: boolean }>();
	// Every URL a page lists, with its bytes, or `undefined` where none were recorded.
	const listed = new Map<string, Uint8Array<ArrayBuffer> | undefined>();

	for (const project of projects) {
		const isHtml = project.name !== undefined;
		const pageUrl = `${indexUrl}${normalize(project.name ?? decodePage(project.page).name)}/`;
		pages.set(pageUrl, { page: project.page, isHtml });
		const files = isHtml ? htmlFiles(project.page, pageUrl) : decodePage(project.page).files;
		for (const file of files) {
			listed.set(file.url, project.files.get(file.filename));
			const sidecar = file["core-metadata"];
			if (sidecar !== undefined && sidecar !== false) {
				listed.set(`${file.url}.metadata`, project.files.get(`${file.filename}.metadata`));
			}
		}
	}

	const log: Array<string> = [];

	const respond = (method: string, url: string, headers: Readonly<Record<string, string>>) => {
		const range = headers["range"];
		log.push(range === undefined ? url : `${url} ${range}`);

		if (method !== "GET") return Effect.succeed(new Response(null, { status: 405 }));

		const served = pages.get(url);
		if (served !== undefined) {
			return Effect.succeed(
				negotiate(served.page, served.isHtml, accepted(headers["accept"])) ??
					new Response(null, { status: 406 }),
			);
		}

		if (!listed.has(url)) return Effect.succeed(new Response(null, { status: 404 }));
		const bytes = listed.get(url);
		// A page lists far more files than a test reads, so only some were recorded.
		// Answering 404 for the rest would pass off a gap in the fixture as the
		// index's answer.
		return bytes === undefined
			? Effect.die(new Error(`${url} is listed, but not recorded: add it to projects.json`))
			: Effect.succeed(ranged(bytes, range));
	};

	// Keyed on the resolved `url`, which carries a query string, and not on
	// `request.url`. A fragment never reaches a server, so it is dropped.
	const client = HttpClient.make((request, url) =>
		Effect.map(
			Effect.suspend(() =>
				respond(request.method, url.href.replace(/#.*$/, ""), request.headers),
			),
			(web) => HttpClientResponse.fromWeb(request, web),
		),
	);

	return { client, log };
};

/** `bytes=0-499`, `bytes=500-` and `bytes=-500`. A list of ranges is served whole. */
const RANGE_RE = /^bytes=(\d*)-(\d*)$/;

/** The first and last byte one `Range` asks for, or `undefined` to serve the whole file. */
const boundsOf = (
	range: string | undefined,
	size: number,
): readonly [number, number] | undefined => {
	const [, first = "", last = ""] = (range === undefined ? null : RANGE_RE.exec(range)) ?? [];
	if (first === "" && last === "") return undefined;
	// A suffix longer than the file starts past its end, as files.pythonhosted.org
	// answers one: RFC 9110 would serve the whole file.
	if (first === "") {
		const length = Number(last);
		return length > size ? [size, size - 1] : [size - length, size - 1];
	}
	return [Number(first), last === "" ? size - 1 : Math.min(Number(last), size - 1)];
};

/** The whole of `bytes`, or the one range `range` asks for. */
const ranged = (bytes: Uint8Array<ArrayBuffer>, range: string | undefined): Response => {
	const size = bytes.length;
	const bounds = boundsOf(range, size);
	if (bounds === undefined) {
		return new Response(bytes, {
			headers: { "accept-ranges": "bytes", "content-length": String(size) },
		});
	}

	const [start, end] = bounds;
	if (start > end) {
		return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
	}
	return new Response(bytes.slice(start, end + 1), {
		status: 206,
		headers: {
			"accept-ranges": "bytes",
			"content-length": String(end + 1 - start),
			"content-range": `bytes ${start}-${end}/${size}`,
		},
	});
};
