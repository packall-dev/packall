---
"@packall/cli": minor
"@packall/core": minor
"@packall/npm": minor
---

Bundles, manifests and import guides are unchanged. Three messages are reworded, and an
`integrity` the engine cannot check is reported differently.

Messages:

- A package with no checksum is warned about with the reason
  `no checksum supplied for verification`. It was `registry advertised no integrity or shasum`.
- The `flat` file-name collision error ends "Use --layout dir to preserve registry paths."
- The `per-spec` archive-name collision error names the two specs and the fix. Both errors no
  longer describe how a scope is flattened.

An `integrity` that holds no hash the engine can check:

- With no well-formed token, such as `notahash`, `sha512-` or only spaces, the package warns
  with the no-checksum reason and is listed in `unverified`, in the summary and in `--json`. The
  reason was `no supported algorithm in "notahash"`, and the package was not listed. `shasum` is
  still not used in its place.
- With only unsupported tokens, the reason quotes the tokens that parsed, single-spaced and with
  the algorithm name in lower case. `  MD5-abc  ` and `md5-abc notahash` both read
  `no supported algorithm in "md5-abc"`. It quoted the string as published.

The file is downloaded and written in every one of these cases, as it was. The manifest records
`integrity` and `shasum` as published, and `--json` prints `integrity` as published.
