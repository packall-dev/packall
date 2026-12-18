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

A non-empty `integrity` with no well-formed token, such as `notahash`, or with only unsupported
hashes now counts as unverified, even under `--no-verify`. A supplied `shasum` is still ignored
when `integrity` is set. The file is still downloaded and written, and the manifest and `--json`
record `integrity` as published.
