# @packall/cli

Bundle npm and PyPI packages with their dependencies for installation on a restricted network.

## Install

```bash
npm install -g @packall/cli
```

This installs `packall`. For a single ecosystem, `@packall/npm` installs `npmb` and
`@packall/pypi` installs `pypib`. Neither takes `--ecosystem`. For a one-off npm run:

```bash
npx @packall/cli react@18.2.0
```

## Common commands

```bash
# Bundle one package and everything it needs
packall react@18.2.0

# Bundle a PyPI package for Python 3.12. Acknowledge the experimental PyPI warning
packall --experimental pypi -e pypi requests==2.32.3 --python 3.12

# Put npm and PyPI in separate directories under one output directory
packall --experimental pypi ms@2.1.3 pypi:requests==2.32.3 --pypi:python 3.12 --layout dir --out ./mixed

# Bundle several roots with a shared, deduplicated download
packall react@18.2.0 react-dom@18.2.0 lodash

# Preview resolution without writing a bundle
packall --dry-run --file package.json

# Bundle a package.json, including development dependencies by default
packall --file package.json

# Bundle only production dependencies
packall --file package.json --prod

# Reproduce the exact versions recorded by a lockfile
packall --file pnpm-lock.yaml

# Bundle a list of specs, one per line
packall --spec-file packages.txt
```

A [prefix](https://packall.vercel.app/docs/guides/ecosystems) selects an ecosystem for one spec.
For npm, `--file` reads a `package.json` or an npm, pnpm or bun lockfile. With `-e pypi`, it
reads requirements files, `pyproject.toml`, `pylock.toml` or `uv.lock`. Use `--spec-file`
for a list of specs, one per line. Use `--out` to choose the output directory, `--layout` to choose
`per-spec`, `single`, `dir`, or `flat`, and `--json` for machine-readable output.

The npm registry options cover `.npmrc` credentials and per-scope registries, a repeatable
`--registry` that can name a scope or every package, `--registry-fallback`, `--timeout`,
transient-only `--retries`, `--concurrency`, and `--rewrite-tarball-host`. Integrity is
verified by default; `--no-verify` is an explicit opt-out.

## Main options

| Option                    | Purpose                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--ecosystem ID`          | Choose the ecosystem for unprefixed specs and `--file`. Defaults to npm.                              |
| `--file PATH`             | Read a manifest, lockfile or Python requirements file in the default ecosystem.                       |
| `--spec-file PATH`        | Read specs from a text file, one per line. Repeatable.                                                |
| `--prod`                  | Exclude npm dev dependencies or Python development groups where the input supports them.              |
| `--python LIST`           | Resolve PyPI packages for the listed interpreters.                                                    |
| `--lockfile MODE`         | Detect, disable, require, or select a lockfile.                                                       |
| `--out DIR`               | Choose the output directory.                                                                          |
| `--layout KIND`           | Write `per-spec`, `single`, `dir`, or `flat` output.                                                  |
| `--all-versions`          | Bundle every published version matching a range.                                                      |
| `--platform LIST`         | Choose the platforms to bundle for.                                                                   |
| `--platform-threshold MB` | Refuse a bundle whose platform-specific files are known to exceed this; upper bounds alone only warn. |
| `--registry URL`          | Replace the default registry. Repeatable.                                                             |
| `--dry-run`               | Resolve and report without prompting or writing a bundle.                                             |
| `--force`                 | Replace existing output files.                                                                        |
| `--non-interactive`       | Take defaults without prompting. Existing files still need explicit overwrite permission.             |
| `--accessible`            | Show numbered choices and plain progress lines without redraws.                                       |
| `--yes`                   | Same behavior as `--non-interactive`.                                                                 |

Enter keeps an existing file at an overwrite question. Ctrl-C, Escape or closing input
during a question cancels the entire run with exit code 130.

Every flag and its default is listed in the [options reference](https://packall.vercel.app/docs/cli/versions/next/reference/cli).
For workflows, see the [packall documentation](https://packall.vercel.app/docs), and for the
programmatic API, the [`@packall/cli`](https://packall.vercel.app/docs/cli/versions/next/api) and
[`@packall/host/cli`](https://packall.vercel.app/docs/host/versions/next/api/cli) API references.

## License

MIT
