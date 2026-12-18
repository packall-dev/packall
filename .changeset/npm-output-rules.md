---
"@packall/cli": minor
"@packall/core": minor
"@packall/npm": minor
---

Three messages are reworded, and an `integrity` the engine cannot check is reported differently.

Messages:

- A package with no checksum is warned about with the reason
  `no checksum supplied for verification`. It was `registry advertised no integrity or shasum`.
- The `flat` file-name collision error ends "Use --layout dir to preserve registry paths."
- The `per-spec` archive-name collision error names the two specs and the fix. Both errors no
  longer describe how a scope is flattened.

An `integrity` that holds no hash the engine can check warns with a new reason. With no
well-formed token, such as `notahash`, it is the no-checksum reason, where it was
`no supported algorithm in "notahash"`, and `shasum` is still not used in its place. With only
unsupported tokens, the reason quotes the tokens that parsed: `md5-abc notahash` reads
`no supported algorithm in "md5-abc"`. The file is still downloaded and written, and the manifest
and `--json` record `integrity` as published.
