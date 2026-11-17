# Packall web app

The web app contains the documentation site and the browser runner. `/run` runs the
workspace's own `@packall/cli` with browser-provided layers — same parser, same handler,
same summary — rather than reimplementing the bundler.

## Development

From the repository root:

```bash
pnpm run dev --filter @packall/web
```

`dev` and `build` both depend on turbo's `docs:gen`, which regenerates the API reference
working pages under `content/docs/api/*/main/` from each package's barrel. Working API pages are gitignored, so the
task is how they get there. `turbo run docs:gen` runs it alone.

The site is served at the Vite development URL: the documentation under `/docs`, the
generated API reference under `/docs/api`, and the interactive runner at `/run`.

## Checks

```bash
pnpm run check --filter @packall/web
pnpm run test --filter @packall/web
pnpm run build --filter @packall/web
```

Released editions are committed snapshots. See [the edition workflow](../../notes/documentation.md#versioned-editions) before freezing or changing one.
