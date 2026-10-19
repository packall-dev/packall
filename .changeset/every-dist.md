---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
---

The engine downloads, checks and lays out every file in `PackageManifest.dists`. The npm backend
returns one file for each version, so an npm bundle, its manifest and its `--json` output are
unchanged.

For a package with several files:

- Its files download one at a time, so `concurrency` is still the number of requests in flight.
  Progress counts packages, and `DownloadCompleted.bytes` is the sum over the package's files.
- The manifest has one entry for each file. The entries of a package share `name`, `version` and
  `reasons`, and each has its own `path`, `tarball`, `bytes` and checksums. `totals.packages` and
  a root's `packageCount` count packages, so they can be lower than the number of entries.
- `flat` layout reports one artifact for each file, and refuses the run when two files want the
  same name.
- `--json` lists the package once, with `integrity` and `tarball` both `null`.
- The package is unverified when any of its files has no checksum. `unverified` in `--json`
  follows it with how many of its files that is: `demo@1.0.0 (1/3)`.
- A warning about a file that could not be verified names the file, and so does the error for a
  file that fails its checksum.

In `@packall/core`:

- `BundleResult.unverifiedFiles` is new. It maps each package in `unverified` to the number of its
  files that came with no checksum.
- The `sizes` passed to `buildManifest` holds a list of byte counts for each package, one for
  each file in the order of `dists`. It held one number.
- `IntegrityError.filename` names the file that failed when its package has more than one. The
  constructor takes it as an optional fifth argument.
