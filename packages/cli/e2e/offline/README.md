# Offline manager comparisons

Build the CLI first with `pnpm exec turbo run build --filter=@packall/cli`.
Run from the repository root on Linux x86-64 with glibc. The reference environment
is Ubuntu 24.04 with Python 3.12.3, distro pip 24.0, uv 0.8.17, Node 24.15.0,
npm 11.6.0 and standalone pnpm 10.6.1 on PATH. Install those before disconnecting.
Corepack may need the network when HOME is empty.

```sh
export EVIDENCE="$(mktemp -d)"
unshare -rn sh -ec '
  ip link set lo up
  python3 -B packages/cli/e2e/offline/run.py "$PWD/packages/cli/dist/bin/packall.js"
' > "$EVIDENCE/results.txt"
```

Append absolute CLI paths to compare additional builds against the same locks.
Before timing, the runner checks the uv member and platform selections in a
separate directory for each build. Each member row identifies the CLI path.
The runner checks that the namespace
has only loopback and no routes. It serves generated metadata, tarballs and wheels
on port 14873. No public registry or publish step is involved. Package payloads
are metadata only. This measures dependency handling, not binary execution or
public network throughput.

The managers generate locks from the same inputs on every run. `locks.json`
pins their SHA-256 digests. If one changes, compare the generated lock and
registry inputs before updating the digest. Set EVIDENCE to a fresh directory
outside the checkout for copies of the projects, locks, expected pins and uv
exports. Without it the runner removes all temporary data.

- uv exports the workspace with the root dev group, including an extra that
  pulls in another package. The member-only production checks evaluate markers
  for Linux 3.11, Linux 3.12 and Windows 3.12. Only the Linux 3.12 case runs pip.
  pip installs from flat wheel files with `--no-index --find-links`.
- npm and pnpm select one workspace. Each has a different host for the same
  peer dependency. The installer must resolve the selected host through the
  adapter and install the Linux optional dependency. The runner reports the
  known extra pnpm host separately. Missing artifacts always fail.
- For Packall, the installer gets a fresh home and only the bundle. The loopback
  registry serves tarballs from that bundle at their locked paths. For native
  npm and pnpm, the transfer is the cache or store populated by a first install.
  A clean project repeats the frozen install with that copy and `--offline`.
  Native Python uses `uv export --locked` and `pip download` to build a wheelhouse.

Each timing row gives manager, required package count, CLI path or native,
cache phase, preparation seconds, preparation HTTP requests, transfer bytes,
total seconds through installation and verification, and install HTTP requests.
Preparation starts with an existing lock. The warm run reuses the producer's
home with fresh output. Tools without persistent caching may repeat every
request. Sizes sum file lengths, including guides or cache indexes. Timings
are single observations. Repeat before drawing performance conclusions.
