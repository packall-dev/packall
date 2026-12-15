export const TARBALL = "https://registry.npmjs.org/tiny/-/tiny-1.0.0.tgz";

/** A registry holding one package, `tiny@1.0.0`, whose tarball is `size` bytes. */
export const registry = (size: number): typeof globalThis.fetch => {
	const packument = {
		name: "tiny",
		"dist-tags": { latest: "1.0.0" },
		versions: { "1.0.0": { name: "tiny", version: "1.0.0", dist: { tarball: TARBALL } } },
	};

	return (input) => {
		const url = input instanceof Request ? input.url : String(input);
		return Promise.resolve(
			url === TARBALL
				? new Response(new Uint8Array(size))
				: new Response(JSON.stringify(packument), {
						headers: { "content-type": "application/json" },
					}),
		);
	};
};
