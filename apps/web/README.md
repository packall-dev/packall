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

## Blog posts and drafts

Add `content/blog/<slug>.mdx` with a lowercase, hyphenated filename. The filename
gives the post its URL at `/blog/<slug>`. Use this frontmatter while writing.

```yaml
---
title: Testing a bundle offline
description: Check that your mirror contains every dependency before the transfer.
date: "2026-12-20"
author: packall maintainers
draft: true
---
```

Import images from beside the post. Files in `public/` ship on every build.
Keep references to drafts out of published pages, shared navigation and metadata.
Drafts are visible to anyone with repository access and to visitors to your local
development or draft preview server. Keep private information out of Git.

Development includes drafts. For a local production-style preview, run these
commands from the repository root. Rebuild after editing.

```bash
pnpm exec turbo run build:drafts --filter=@packall/web
pnpm --filter @packall/web preview:drafts
```

The uncached build writes to `apps/web/.drafts/`. Never deploy that directory.
Ordinary builds omit drafts, including on Vercel Preview and Production. A preview
server serves existing output. It cannot change which posts were built.

On approval, set the publication date and remove `draft` or set it to `false`.
The same rule applies to draft guides. For the ecosystems release, publish the
migration guide with the announcement, link it from the affected packages’
release notes and check the Options card against the released CLI reference.

## Checks

```bash
pnpm run check --filter @packall/web
pnpm run test --filter @packall/web
pnpm run build --filter @packall/web
```

Released editions are committed snapshots. See [the edition workflow](../../notes/documentation.md#versioned-editions) before freezing or changing one.
