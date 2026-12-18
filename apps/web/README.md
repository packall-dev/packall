# Packall web app

The web app contains the documentation site and the browser runner. `/run` runs the
workspace's `packall`, `npmb` and `pypib` commands with browser-provided layers.
The form composes `packall` arguments. The terminal also runs the fixed commands from
`@packall/npm/command` and `@packall/pypi/command`.

## Development

From the repository root:

```bash
pnpm run dev --filter @packall/web
```

`dev` and `build` depend on turbo's `docs:gen`. It validates each package's exports and
regenerates APIs under `content/docs/<package>/versions/next/api/`. Those API folders are
gitignored; authored `versions/next` pages and package metadata are committed. Release capture
copies a package's `versions/next` directory to `versions/<semver>`, freezes `<Flags />`,
`<PluginFlags />` and `<include>` directives, pins `versions/next` links, and leaves `versions/next` editable. See the
edition workflow below.

`/docs` opens the unversioned general docs with sidebar navigation to each package's versions
and changelog. `/docs/<package>` redirects to that package's newest released version,
`/docs/<package>/changelog` holds shared release notes across all versions, and `/run` is the
browser runner. Inside a package version, Fumadocs renders the package and version dropdowns
from the folder tree.

## Checks

```bash
pnpm run check --filter @packall/web
pnpm run test --filter @packall/web
pnpm run build --filter @packall/web
```

Released editions are committed snapshots. See [the edition workflow](../../notes/documentation.md#versioned-editions) before freezing or changing one.
