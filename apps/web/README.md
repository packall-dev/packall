# Packall web app

The web app contains the documentation site and the browser runner. `/run` runs the
workspace's own `@packall/cli` with browser-provided layers — same parser, same handler,
same summary — rather than reimplementing the bundler.

## Development

From the repository root:

```bash
pnpm run dev --filter @packall/web
```

`dev` and `build` depend on turbo's `docs:gen`. It validates each package's exports and
regenerates APIs in its configured `content/docs/<package>/next/api/`. Those API folders
are gitignored; authored next pages and metadata are committed. With no next roots
configured on main, generation writes nothing and the build serves committed semver
snapshots. After the approved sync to next, populate next roots from that branch's source.
Release capture copies a complete package next edition to its own manifest semver, freezes
flags/includes/links, and leaves next editable. See the edition workflow below.

`/docs` opens an unversioned product introduction with native package navigation.
`/docs/<package>` resolves that package's own default, and `/run` is the browser runner.
Inside a package, native package and version dropdowns use its independent editions.
Choices come from native metadata; there is no separate package-list page or global version.

## Checks

```bash
pnpm run check --filter @packall/web
pnpm run test --filter @packall/web
pnpm run build --filter @packall/web
```

Released editions are committed snapshots. See [the edition workflow](../../notes/documentation.md#versioned-editions) before freezing or changing one.
