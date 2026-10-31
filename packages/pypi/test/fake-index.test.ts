import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";

import { makeFakeIndex, SIMPLE_JSON } from "./fake-index.js";
import { recorded } from "./fixtures.js";

const INDEX = "https://pypi.test/simple/";
const FILES = "https://files.pythonhosted.org/packages/";
const WHEEL = `${FILES}f9/9b/335f9764261e915ed497fcdeb11df5dfd6f7bf257d4a6a2a686d80da4d54/requests-2.32.3-py3-none-any.whl`;
const WHEEL_SIZE = 64_928;

const projects = ["requests", "numpy", "cryptography"].map(recorded);
// Empty if it was never recorded, which fails every comparison against it.
const wheel =
	recorded("requests").files.get("requests-2.32.3-py3-none-any.whl") ?? new Uint8Array();

/** Sends one GET to a fresh index holding every recorded project. */
const get = (url: string, headers: Record<string, string> = {}) =>
	HttpClient.get(url, { headers }).pipe(
		Effect.provideService(HttpClient.HttpClient, makeFakeIndex(projects).client),
	);

const sha256 = (bytes: ArrayBuffer): string =>
	createHash("sha256").update(new Uint8Array(bytes)).digest("hex");

describe("the project page", () => {
	it.effect.each(["requests", "numpy", "cryptography"])("serves %s as recorded", (name) =>
		Effect.gen(function* () {
			const response = yield* get(`${INDEX}${name}/`, { accept: SIMPLE_JSON });

			expect.soft(response.status).toBe(200);
			expect.soft(response.headers["content-type"]).toBe(SIMPLE_JSON);
			expect.soft(yield* response.text).toBe(recorded(name).page);
		}),
	);

	// PEP 691 lets an index refuse a media type it cannot send. The fake sends no
	// HTML, so a backend that forgets to ask for JSON fails here, and not against
	// pypi.org, which would answer it with HTML.
	it.effect.each(["text/html", `${SIMPLE_JSON}-extra`])(
		"refuses a request that accepts %s",
		(accept) =>
			Effect.gen(function* () {
				const response = yield* get(`${INDEX}requests/`, { accept });

				expect(response.status).toBe(406);
			}),
	);

	it.effect("serves JSON named among other types, with parameters", () =>
		Effect.gen(function* () {
			const response = yield* get(`${INDEX}requests/`, {
				accept: `text/html;q=0.01, ${SIMPLE_JSON}; q=1.0`,
			});

			expect(response.status).toBe(200);
		}),
	);

	// PEP 503 normalizes runs of `-`, `_` and `.` to one `-`, and lowercases.
	it.effect("serves a page under its normalized name", () =>
		Effect.gen(function* () {
			const page = JSON.stringify({ name: "Zope.Interface_Extra", files: [] });
			const response = yield* HttpClient.get(`${INDEX}zope-interface-extra/`, {
				headers: { accept: SIMPLE_JSON },
			}).pipe(
				Effect.provideService(
					HttpClient.HttpClient,
					makeFakeIndex([{ page, files: new Map() }]).client,
				),
			);

			expect(response.status).toBe(200);
		}),
	);

	it.effect("serves JSON to a request for the latest version", () =>
		Effect.gen(function* () {
			const response = yield* get(`${INDEX}requests/`, {
				accept: "application/vnd.pypi.simple.latest+json",
			});

			expect.soft(response.status).toBe(200);
			expect.soft(response.headers["content-type"]).toBe(SIMPLE_JSON);
		}),
	);

	it.effect("answers 404 for a project it does not hold", () =>
		Effect.gen(function* () {
			const response = yield* get(`${INDEX}flask/`, { accept: SIMPLE_JSON });

			expect(response.status).toBe(404);
		}),
	);
});

describe("the metadata sidecar", () => {
	it.effect("serves the bytes the page's core-metadata hash describes", () =>
		Effect.gen(function* () {
			const response = yield* get(`${WHEEL}.metadata`);
			const bytes = yield* response.arrayBuffer;

			expect.soft(response.status).toBe(200);
			expect
				.soft(sha256(bytes))
				.toBe("658ee8454c1e2e76fb8c2127116f61156b3b22941b3559c00389dca70038581a");
			expect.soft(new TextDecoder().decode(bytes)).toContain("Requires-Dist: idna <4,>=2.5");
		}),
	);

	it.effect("answers 404 for an sdist that reports `core-metadata: false`", () =>
		Effect.gen(function* () {
			const response = yield* get(
				`${FILES}a7/35/c495bffc2056f2dadb32434f1feedd79abde2a7f8363e1974afa9c33c7e2/cryptography-45.0.7.tar.gz.metadata`,
			);

			expect(response.status).toBe(404);
		}),
	);
});

describe("file bytes", () => {
	it.effect("serves the whole file the page's sha256 describes", () =>
		Effect.gen(function* () {
			const response = yield* get(WHEEL);
			const bytes = yield* response.arrayBuffer;

			expect.soft(response.status).toBe(200);
			expect.soft(bytes.byteLength).toBe(WHEEL_SIZE);
			expect
				.soft(sha256(bytes))
				.toBe("70761cfe03c773ceb22aa2f671b4757976145175cdfca038c02654d061d6dcc6");
		}),
	);

	// A ranged read of a wheel asks for its first bytes, and then for its last
	// ones, where the end of central directory record sits.
	it.effect.each([
		{ range: "bytes=0-3", start: 0, end: 3 },
		{ range: "bytes=64924-", start: 64_924, end: WHEEL_SIZE - 1 },
		{ range: "bytes=-22", start: WHEEL_SIZE - 22, end: WHEEL_SIZE - 1 },
		{ range: `bytes=-${WHEEL_SIZE}`, start: 0, end: WHEEL_SIZE - 1 },
		{ range: "bytes=0-99999", start: 0, end: WHEEL_SIZE - 1 },
	])("serves $range as one part", ({ range, start, end }) =>
		Effect.gen(function* () {
			const response = yield* get(WHEEL, { range });
			const bytes = new Uint8Array(yield* response.arrayBuffer);

			expect.soft(response.status).toBe(206);
			expect
				.soft(response.headers["content-range"])
				.toBe(`bytes ${start}-${end}/${WHEEL_SIZE}`);
			expect.soft(response.headers["content-length"]).toBe(String(end + 1 - start));
			expect.soft(bytes).toEqual(wheel.slice(start, end + 1));
		}),
	);

	// A fragment, such as the `#sha256=` of an HTML link, never reaches a server.
	it.effect("ignores a URL's fragment", () =>
		Effect.gen(function* () {
			const response = yield* get(`${WHEEL}#sha256=70761cfe`);

			expect(response.status).toBe(200);
		}),
	);

	// A suffix longer than the file gets the same 416 from files.pythonhosted.org,
	// where RFC 9110 would serve the whole file.
	it.effect.each([`bytes=${WHEEL_SIZE}-`, `bytes=-${WHEEL_SIZE + 1}`])(
		"answers 416 for %s, past the end",
		(range) =>
			Effect.gen(function* () {
				const response = yield* get(WHEEL, { range });

				expect.soft(response.status).toBe(416);
				expect.soft(response.headers["content-range"]).toBe(`bytes */${WHEEL_SIZE}`);
			}),
	);

	// A 404 would pass off a gap in the fixtures as the index's answer.
	it.effect("dies on a file the page lists but nothing recorded", () =>
		Effect.gen(function* () {
			const defect = yield* get(
				`${FILES}8c/3d/1e1db36cfd41f895d266b103df00ca5b3cbe965184df824dec5c08c6b803/numpy-2.2.6-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl`,
			).pipe(
				Effect.as(undefined),
				Effect.catchDefect((cause) => Effect.succeed(cause)),
			);

			expect(String(defect)).toContain("add it to projects.json");
		}),
	);
});

it.effect("logs each URL it is asked for, with its range", () =>
	Effect.gen(function* () {
		const index = makeFakeIndex(projects);
		yield* Effect.provideService(
			Effect.all([
				HttpClient.get(`${INDEX}requests/`, { headers: { accept: SIMPLE_JSON } }),
				HttpClient.get(WHEEL, { headers: { range: "bytes=-22" } }),
			]),
			HttpClient.HttpClient,
			index.client,
		);

		expect(index.log).toEqual([`${INDEX}requests/`, `${WHEEL} bytes=-22`]);
	}),
);
