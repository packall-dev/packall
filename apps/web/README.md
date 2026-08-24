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
pages under `content/docs/api/` from each package's barrel. They are gitignored, so the
task is how they get there. `turbo run docs:gen` runs it alone.

The site is available at the Vite development URL, with [documentation](/docs) and the
interactive runner at `/run`. The [generated API reference](/docs/api) is available from
the documentation site.

## Checks

```bash
pnpm run check --filter @packall/web
pnpm run test --filter @packall/web
pnpm run build --filter @packall/web
```
