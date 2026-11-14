---
"@packall/npm": minor
---

`NpmEcosystem.sizeBound` is the most a tarball can be, from the `unpackedSize` and `fileCount` its
packument gives. The backend's `size` asks the registry for a tarball's length with
`Range: bytes=0-0`, once per tarball, and `NpmRegistryOptions.probeSizes` turns that off where the
answer's `Content-Range` cannot be read, as in a browser.
