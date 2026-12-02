# Documentation

## Versioned editions

Documentation versions belong to packages, never to the site as a whole. Current matching
package versions are coincidental and must not couple their docs.

- `/docs` holds the unversioned general docs: introduction, getting started, guides,
  troubleshooting, and the website changelog. They describe the workflow shared by the CLI and the
  browser runner, are edited in place, and are never captured into a package edition. The sidebar
  lists them above a `Packages` separator, under which each package folder opens its newest
  released edition and expands to its versions plus its unversioned changelog.
- Package layouts are derived directly from `content/docs/<package>/meta.json` (`root: "package"`
  without a manual `pages` list), `content/docs/<package>/versions/` (auto-titled `Versions`),
  and `content/docs/<package>/versions/<edition>/meta.json` (`root: "version"`, using `"..."` to
  auto-discover pages before the `[Changelog](...)` link). Each package's newest released semver
  (ignoring `next`) is its default landing edition.
- Unversioned package files sit directly under `<package>/`, such as `<package>/changelog.mdx`,
  which includes the package's `CHANGELOG.md` once for all versions. Viewing a package changelog
  keeps the `@packall/<pkg>` package switcher and `General docs` link while keeping `Versions`
  links collapsed to one link per version.
- Viewing a version under `/docs/<package>/versions/<edition>/` renders both native dropdowns
  (package switcher and version switcher) and links `Changelog` to
  `/docs/<package>/changelog#<version-anchor>` (or `/docs/<package>/changelog` on `next`).
- `/docs/cli/versions/<edition>/` owns the flag reference, JSON output, integration guide, and
  CLI API reference.
- `/docs/core/versions/<edition>/` owns the engine integration guide and API reference.
- `/docs/npm/versions/<edition>/`, `/docs/pypi/versions/<edition>/` and
  `/docs/cli-core/versions/<edition>/` own each package's overview and API reference.
- `/docs/registry-npm/versions/<edition>/` owns the npm backend overview and API reference up
  to 0.6.0. Its `next` edition says the package is now `@packall/npm`, and its changelog page
  includes `packages/npm/CHANGELOG.md`, which carries the package's history under the new name.

`packageNavigation` removes file-path projection references (`$ref`) from package root folders
so switching packages opens that package's default edition instead of projecting across
packages, places the `Versions` folder (`defaultOpen: true`) ahead of shared package files
such as `Changelog`, and sorts version folders newest-first with `next` listed after released
semvers. Inside `DocsFrame`, versioned package pages pass the canonical tree while general
and unversioned package pages pass `collapsedVersionsTree` (with a distinct root `$id` so
Fumadocs' `TreeContextProvider` swaps sidebars reliably on client transitions), letting
Fumadocs hide/show dropdowns natively from the active path.

## Links, search and static output

`apps/web/src/features/docs/versions.ts` maintains the legacy path redirects preserved from pre-versioned docs (such as `/docs/api`, `/docs/reference/cli`, `/docs/api/cli`, `/docs/changelog/web`) plus bare `/docs/<package>` redirects to the newest released version. Unqualified links outside `/docs/` are left untouched.

For `/docs/api`, HTTP responses render its default owner (`/docs/core/versions/<default>/integration`) with a canonical `<link>` and emit `canonicalize: true`. After hydration, browsers holding a fragment (such as `#run-the-command-itself` or `#present-the-command-surface`) redirect client-side to the CLI integration page with that fragment preserved.

Search tags are `<package>/<edition>` and `<package>` for versioned pages (plus `latest` on each package's default released edition), `latest`, `<package>`, and all of that package's editions for unversioned package pages (so changelogs stay searchable in every scope), and `general` plus `latest` for general docs. General pages default to `latest`, package-root pages default to `<package>`, and versioned pages default to `<package>/<edition>`. `/api/search` attaches scope-aware breadcrumbs (such as `General`, `@packall/<package>`, and `@packall/<package> > <edition>`) so cross-scope results remain distinguishable. Static search index generation skips bare `/docs/<package>` redirect paths. `allowClear: true` and scope tags in `RootProvider` let visitors switch or clear filters to search all editions including `next`.

A request whose `Accept` prefers `text/markdown` or `text/x-markdown` to HTML gets Markdown at the
same URL, typed as the Markdown type it weighed highest, and a tie goes to Markdown. HTML takes
its weight from the most specific range that matches it, and Markdown counts only where a range
names it. Docs pages send Fumadocs' processed Markdown (`includeProcessedMarkdown`) under front
matter giving the title, description, canonical `url` and `docs_index`, the `llms.txt` that lists
the page. A page outside its package's latest release also gets `latest_url`, the link its edition
banner shows: the same page in the latest release, or that edition's overview when it has no such
page. `editionNotice` in `features/docs/versions.ts` derives both from the page tree. `/` sends the docs introduction followed by the landing page's questions. A missing page is still a 404,
with a Markdown body that links to `/docs`. A page with no Markdown form, such as `/run`, sends
its HTML, or a 406 in Markdown when the request refuses HTML. Frozen editions carry their flag
tables as rendered HTML, and the Markdown keeps that HTML.

The pages are static files on Vercel, so `apps/web/vite.config.ts` puts two Vercel routes ahead
of the filesystem: one adds `Vary: Accept` to every page, and one sends any request that names
Markdown to the server function. There, the server entry `apps/web/src/server.ts` weighs the
header before the router sees it. When HTML is the answer, the router is handed `Accept: text/html`,
because its own check reads no weights, is case-sensitive, and refuses `text/*`. Server functions and server routes such as `/api/search` bypass negotiation and reach the router unchanged.

The same Markdown is a file at the page's URL plus `.md`, and `/index.md` for `/`, for agents that
cannot set `Accept`. Each page links its file as a `text/markdown` alternate, and docs pages carry
Fumadocs' Copy Markdown button. A file is prerendered for every docs page; any other `.md` path
reaches `apps/web/src/server.ts`, which redirects as the page would and answers 404 where the page
has no Markdown form.

## Nothing is stated twice

Flags come from `packages/cli-core/src/descriptors.ts`, APIs from package barrels, names and source
versions from manifests, and changelogs from Changesets. Semver snapshots record flags,
includes, and resolved `versions/next` links at release time instead of reading live source.

`docs:gen` validates manifests and subpath descriptions for all packages and regenerates
`content/docs/<package>/versions/next/api/` via TypeScript 7 for every package with a
`versions/next/meta.json`. Those `versions/next/api/` directories are gitignored; authored
`versions/next` pages and released semver snapshots under `versions/<semver>/` are committed.
A new subpath needs a description in `apps/web/scripts/api-reference.mjs`, or `docs:gen` fails.

## Discovery files

`/sitemap.xml`, `/robots.txt` and `/llms.txt` are server routes under `apps/web/src/routes/`,
prerendered to static files through the `pages` list in `vite.config.ts`, as are the `.md` files
and each edition's `llms.txt` and `llms-full.txt`, which `apps/web/src/server.ts` answers.

- The sitemap lists every route in the router that renders a page and has no path parameters,
  then every page `source.getPages()` returns, without bare `/docs/<package>` redirects. New
  routes, docs pages, generated API pages and editions join it on their own. A route that renders
  but should stay out sets `staticData: { sitemap: false }`, as `/run/configure` does. Legacy
  redirects are not pages of either kind.
- `llms.txt` is a short description in `features/discovery/llms-txt.ts` (what packall is, when to
  use it, its interfaces) followed by the index Fumadocs' `llms()` builds from the page tree,
  configured in `features/docs/llms.ts`. The description names no versions, flags or examples, so a
  release does not change it; the index carries every link, each to a page's `.md`. Each package
  edition is one link to its own `/docs/<package>/versions/<edition>/llms.txt`, which lists its
  pages, and `llms-full.txt` beside it holds them all. There is no site-wide `llms-full.txt`,
  because every edition repeats most of the one before it.
- Canonical URLs, the sitemap and `llms.txt` are absolute against `VITE_SITE_URL`, or
  `appConfig.url` when a build has none.

## Historical fidelity

Released semver editions under `content/docs/<package>/versions/<semver>/` are committed and
immutable. `<Flags />` and `<include>` tags are expanded to static MDX/markup at release capture
time, and numbered `versions/[0-9]*/**` directories are excluded from `.oxfmtrc.json` formatting.

## Releasing one package's complete next edition

1. Finish the package's source changes and author edits under `content/docs/<package>/versions/next/`.
   Cross-package links from `versions/next/` point at `/docs/<other>/versions/next...` (or
   `/docs/<other>/changelog`) until release capture pins them. Follow `CONTRIBUTING.md`'s
   changeset and version rules so the package's `package.json` holds the target exact semver.
2. Run `pnpm exec turbo run docs:gen --filter=@packall/web` in the release checkout to refresh
   `content/docs/<package>/versions/next/api/`.
3. Run `pnpm --filter @packall/web exec tsx scripts/capture-docs.tsx <package>`. It copies
   `content/docs/<package>/versions/next` to `content/docs/<package>/versions/<semver>`, freezes
   `<include>` and `<Flags />`, pins `/docs/<pkg>/versions/next` links (requiring released
   editions for any cross-package `versions/next` target), sets the changelog anchor link in
   `meta.json`, and refuses to overwrite an existing version directory. `versions/next` stays
   editable for ongoing work.
4. Run `pnpm run verify`, zero-warning `pnpm run lint`, `docs:gen`, and `build`,
   then review and commit the captured snapshot.

## Analytics

Docs edition names do not control analytics. Umami requires a Vercel deployment,
`VERCEL_GIT_COMMIT_REF` equal to `main` or `next`, and a nonempty website ID. Script loading
and custom events share the gate. Tags distinguish `main` and `next`. URL queries and
fragments stay excluded; feature previews and local runs send no pageviews or events.

## Repository notes

`requirements.md` defines requirements; `decisions.md` records settled choices; `traps.md` records
costly bugs; this document owns documentation generation and edition workflow. API source doc
comments are consumer contracts and never point to notes. The barrel defines the public API.
`@effect/docgen` is not used because it requires pervasive `@since` tags and a TypeScript 5 peer
dependency, while this project uses TypeScript 7.

### Working documents, which are temporary by design

A feature large enough to need designing before it is built gets a pair of notes named for
it — `<feature>-spec.md`, the design, and `<feature>-plan.md`, which says where each piece of
that design lands in the permanent notes and in what order the work ships.

**A pair is deleted once its fold is done.** They are scaffolding. Left behind, they become a
second description of decisions that now live in `requirements.md`, `decisions.md` and
`traps.md` — the duplication this file exists to prevent, with the added trap that the
scaffolding reads as current.

A plan is therefore the checklist for its own deletion: when everything it lists has been
written into the permanent notes, both files go. Whatever pairs exist are visible in the
directory, which is a better place to look than a list here that goes stale the moment one
is folded in.
