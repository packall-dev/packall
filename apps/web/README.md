# Packall web app

The web app contains the documentation site and the browser runner. It runs the
published `@packall/cli` command with browser-provided layers; `/run` is not a separate
reimplementation of the bundler.

## Development

From the repository root:

```bash
pnpm run dev --filter @packall/web
```

Run `docs:gen` before `dev` when the public package API or its TSDoc changes. It
regenerates the API reference pages under `content/docs/api/`.

The site is available at the Vite development URL, with [documentation](/docs) and the
interactive runner at `/run`. The [generated API reference](/docs/api) is available from
the documentation site.

## Checks

```bash
pnpm run check --filter @packall/web
pnpm run test --filter @packall/web
pnpm run build --filter @packall/web
```
