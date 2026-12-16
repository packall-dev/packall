import { createSign, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { strictTls } from "@packall/core";
import type { TlsSettings } from "@packall/core";
import { layerTransport } from "@packall/host/node";
import { Transport } from "@packall/plugin";

const derLength = (length: number): Buffer =>
	length < 128
		? Buffer.from([length])
		: length < 256
			? Buffer.from([0x81, length])
			: Buffer.from([0x82, length >> 8, length & 0xff]);

const tlv = (tag: number, ...parts: ReadonlyArray<Buffer>): Buffer => {
	const body = Buffer.concat(parts);
	return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
};

const seq = (...parts: ReadonlyArray<Buffer>): Buffer => tlv(0x30, ...parts);
const set = (...parts: ReadonlyArray<Buffer>): Buffer => tlv(0x31, ...parts);
const oid = (bytes: ReadonlyArray<number>): Buffer => tlv(0x06, Buffer.from(bytes));
const utf8 = (text: string): Buffer => tlv(0x0c, Buffer.from(text, "utf8"));
const utc = (text: string): Buffer => tlv(0x17, Buffer.from(text, "ascii"));
const bitString = (bytes: Buffer): Buffer => tlv(0x03, Buffer.from([0]), bytes);
const derInt = (bytes: ReadonlyArray<number>): Buffer => {
	const buf = Buffer.from(bytes);
	return tlv(0x02, (buf[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
};

/** Generates a self-signed X.509 v3 CA/server certificate valid for 127.0.0.1. */
const makeLoopbackCert = (commonName: string, serial: number) => {
	const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
	const spki = publicKey.export({ type: "spki", format: "der" });
	const sigAlg = seq(oid([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])); // ecdsa-with-SHA256
	const subject = seq(set(seq(oid([0x55, 0x04, 0x03]), utf8(commonName))));
	const validity = seq(utc("240101000000Z"), utc("350101000000Z"));
	const basicConstraints = seq(
		oid([0x55, 0x1d, 0x13]),
		tlv(0x01, Buffer.from([0xff])),
		tlv(0x04, seq(tlv(0x01, Buffer.from([0xff])))),
	);
	const san = seq(
		oid([0x55, 0x1d, 0x11]),
		tlv(0x04, seq(tlv(0x87, Buffer.from([127, 0, 0, 1])))),
	);
	const tbs = seq(
		tlv(0xa0, derInt([2])),
		derInt([serial]),
		sigAlg,
		subject,
		validity,
		subject,
		spki,
		tlv(0xa3, seq(basicConstraints, san)),
	);
	const signature = createSign("SHA256").update(tbs).sign(privateKey);
	const der = seq(tbs, sigAlg, bitString(signature));
	const base64 = der.toString("base64");
	const lines: Array<string> = [];
	for (let at = 0; at < base64.length; at += 64) lines.push(base64.slice(at, at + 64));
	return {
		cert: `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`,
		key: privateKey.export({ type: "pkcs8", format: "pem" }),
	};
};

type LoopbackServer = {
	readonly url: string;
	readonly cert: string;
	readonly close: () => Promise<void>;
};

const startServer = async (
	commonName: string,
	serial: number,
	body: string,
): Promise<LoopbackServer> => {
	const { cert, key } = makeLoopbackCert(commonName, serial);
	const server = createServer({ key, cert }, (_req, res) => {
		res.writeHead(200, { "content-type": "text/plain" });
		res.end(body);
	});
	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve);
	});
	const address = server.address();
	if (address === null || typeof address === "string") {
		throw new Error("Expected TCP address for loopback HTTPS server");
	}
	const { port }: AddressInfo = address;
	return {
		url: `https://127.0.0.1:${port}/`,
		cert,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			}),
	};
};

const fetchText = (url: string, tls: TlsSettings) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const transport = yield* Transport;
			const built = yield* Layer.build(transport.layerFor({ requestTimeoutMs: 5_000, tls }));
			const client = Context.get(built, HttpClient.HttpClient);
			const response = yield* client.get(url);
			return yield* response.text;
		}).pipe(Effect.scoped, Effect.provide(layerTransport)),
	);

const tlsCauseCode = (url: string, tls: TlsSettings) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const transport = yield* Transport;
			const built = yield* Layer.build(transport.layerFor({ requestTimeoutMs: 5_000, tls }));
			const client = Context.get(built, HttpClient.HttpClient);
			const error = yield* Effect.flip(client.get(url));
			let current: unknown = error.reason.cause;
			while (current && typeof current === "object") {
				if ("code" in current && typeof current.code === "string") return current.code;
				current = "cause" in current ? current.cause : undefined;
			}
			return undefined;
		}).pipe(Effect.scoped, Effect.provide(layerTransport)),
	);

describe("node layerTransport TLS trust store", () => {
	const originalDefault = [...getCACertificates("default")];
	let defaultServer: LoopbackServer;
	let customServer: LoopbackServer;
	let untrustedServer: LoopbackServer;

	beforeAll(async () => {
		defaultServer = await startServer("packall-test-default-ca", 1, "from-default");
		customServer = await startServer("packall-test-custom-ca", 2, "from-custom");
		untrustedServer = await startServer("packall-test-untrusted-ca", 3, "from-untrusted");
		setDefaultCACertificates([...originalDefault, defaultServer.cert]);
	});

	afterAll(async () => {
		setDefaultCACertificates(originalDefault);
		await Promise.all([defaultServer.close(), customServer.close(), untrustedServer.close()]);
	});

	it("uses Node's default trust store when tls.ca is empty and rejects unknown CAs", async () => {
		await expect(fetchText(defaultServer.url, strictTls)).resolves.toBe("from-default");
		await expect(tlsCauseCode(customServer.url, strictTls)).resolves.toBe(
			"DEPTH_ZERO_SELF_SIGNED_CERT",
		);
		await expect(tlsCauseCode(untrustedServer.url, strictTls)).resolves.toBe(
			"DEPTH_ZERO_SELF_SIGNED_CERT",
		);
	});

	it("appends tls.ca to Node's default trust store without replacing it", async () => {
		const withCustomCa: TlsSettings = { rejectUnauthorized: true, ca: [customServer.cert] };

		await expect(fetchText(customServer.url, withCustomCa)).resolves.toBe("from-custom");
		await expect(fetchText(defaultServer.url, withCustomCa)).resolves.toBe("from-default");
		// Negative control: verification stays enforced for an unrelated untrusted CA.
		await expect(tlsCauseCode(untrustedServer.url, withCustomCa)).resolves.toBe(
			"DEPTH_ZERO_SELF_SIGNED_CERT",
		);
	});

	it("honors rejectUnauthorized: false for untrusted certificates", async () => {
		await expect(
			fetchText(untrustedServer.url, { rejectUnauthorized: false, ca: [] }),
		).resolves.toBe("from-untrusted");
	});
});
