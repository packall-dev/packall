---
"@packall/web": patch
---

"Bundle from a file" covers a Python project: `pylock.toml`, `uv.lock`, and a `pyproject.toml`
that finds its lock. The API reference documents `LockedTree.refresh`, `LockedTree.unbundled`, `UnbundledPin`,
`LockedResolveOptions.resolvesFresh`, `InputFileResult.specs`, `PypiEcosystemOptions.dev`, and
`PypiEcosystem`'s input files, `lockfiles`, `readInputFile`, `followsEdge` and `bundledFiles`. The
PyPI overview says what `--file` reads.
