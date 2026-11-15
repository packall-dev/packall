# @packall/cli

Bundle npm packages and their complete dependency closure into tarballs that can be
carried across an air gap and imported into a restricted registry.

## Install

```bash
npm install -g @packall/cli
```

The package installs `packall`. `npmb`, which bundles npm packages only and has no
`--ecosystem` flag, is in [`@packall/npm`](https://www.npmjs.com/package/@packall/npm). For a
one-off run:

```bash
npx @packall/cli react@18.2.0
```

## Common commands

```bash
# Bundle one package and everything it needs
packall react@18.2.0

# Bundle several roots with a shared, deduplicated download
packall react@18.2.0 react-dom@18.2.0 lodash

# Preview resolution without downloading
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

Input can be package specs, a `package.json`, npm/pnpm/bun lockfile, or a text file with
one spec per line. Use `--out` to choose the output directory, `--layout` to choose
`per-spec`, `single`, `dir`, or `flat`, and `--json` for machine-readable output.

The registry options cover `.npmrc` credentials and per-scope registries, a repeatable
`--registry` that can name a scope or every package, `--registry-fallback`, `--timeout`,
transient-only `--retries`, `--concurrency`, and `--rewrite-tarball-host`. Integrity is
verified by default; `--no-verify` is an explicit opt-out.

## Main options

| Option                    | Purpose                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--file PATH`             | Read a `package.json` or a lockfile.                                                                  |
| `--spec-file PATH`        | Read specs from a text file, one per line. Repeatable.                                                |
| `--prod`                  | Exclude `devDependencies` when reading a `package.json`.                                              |
| `--lockfile MODE`         | Detect, disable, require, or select a lockfile.                                                       |
| `--out DIR`               | Choose the output directory.                                                                          |
| `--layout KIND`           | Write `per-spec`, `single`, `dir`, or `flat` output.                                                  |
| `--all-versions`          | Bundle every published version matching a range.                                                      |
| `--platform LIST`         | Choose the platforms to bundle for.                                                                   |
| `--platform-threshold MB` | Refuse a bundle whose platform-specific files are known to exceed this; upper bounds alone only warn. |
| `--registry URL`          | Replace the default registry. Repeatable.                                                             |
| `--dry-run`               | Resolve and report without downloading.                                                               |
| `--force`                 | Replace existing output files.                                                                        |
| `--yes`                   | Never prompt; use defaults.                                                                           |

Every flag and its default is listed in the [options reference](https://packall.vercel.app/docs/reference/cli).
For workflows, see the [packall documentation](https://packall.vercel.app/docs), and for the
programmatic API, the [`@packall/cli`](https://packall.vercel.app/docs/api/cli) and
[`@packall/cli-core`](https://packall.vercel.app/docs/api/cli-core) API references.

## License

MIT
