# Documentation

## Versioned editions

Each package has its own release history. Capture its documentation under its own version,
even when another package ships on the same day.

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
- `/docs/npm/versions/<edition>/`, `/docs/pypi/versions/<edition>/`,
  `/docs/host/versions/<edition>/` and `/docs/plugin/versions/<edition>/` own each package's overview and API reference.
- `/docs/registry-npm/versions/<edition>/` owns the npm backend overview and API reference up
  to 0.6.0. Its `next` edition explains the rename to `@packall/npm`. Both changelogs keep
  the pre-rename history. Each page includes its own package’s `CHANGELOG.md` so an edition’s
  link targets the right release even when the shim and npm versions differ.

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

Apart from `/docs/api`, the build prerenders each of these paths by following its redirect, so
Vercel answers 200 with the target page and its canonical `<link>`, and the browser then replaces
the URL.

For `/docs/api`, HTTP responses render its default owner (`/docs/core/versions/<default>/integration`) with a canonical `<link>` and emit `canonicalize: true`. After hydration, browsers holding a fragment (such as `#run-the-command-itself` or `#present-the-command-surface`) redirect client-side to the CLI integration page with that fragment preserved.

Search tags are `<package>/<edition>` and `<package>` for versioned pages (plus `latest` on each package's default released edition), `latest`, `<package>`, and all of that package's editions for unversioned package pages (so changelogs stay searchable in every scope), and `general` plus `latest` for general docs. General pages default to `latest`, package-root pages default to `<package>`, and versioned pages default to `<package>/<edition>`. `/api/search` attaches scope-aware breadcrumbs (such as `General`, `@packall/<package>`, and `@packall/<package> > <edition>`) so cross-scope results remain distinguishable. The index is a static file with no extension, so `vite.config.ts` sets its content type to JSON. Static search index generation skips bare `/docs/<package>` redirect paths. `allowClear: true` and scope tags in `RootProvider` let visitors switch or clear filters to search all editions including `next`.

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

A missing page is a 404 in JSON, as an RFC 9457 problem document that names `/llms.txt`, when the
request names `application/json` or `application/problem+json` and weighs it above Markdown and at
least as high as HTML. The response carries whichever of the two types the request weighed highest. The router alone would answer 406, which says the page exists in
another form. Published pages have no JSON form, and the site publishes no OpenAPI document because
it has no HTTP API.

The same Markdown is a file at the page's URL plus `.md`, and `/index.md` for `/`, for agents that
cannot set `Accept`. Each page links its file as a `text/markdown` alternate, and docs pages carry
Fumadocs' Copy Markdown button. A file is prerendered for every docs page; any other `.md` path
reaches `apps/web/src/server.ts`, which redirects as the page would and answers 404 where the page
has no Markdown form.

## Nothing is stated twice

Flags come from `@packall/cli`’s composition of shared and plugin descriptors, APIs from package barrels, names and source
versions from manifests, and changelogs from Changesets. Semver snapshots record flags,
includes, and resolved `versions/next` links at release time instead of reading live source.

`docs:gen` validates manifests and subpath descriptions and regenerates
`content/docs/<package>/versions/next/api/` via TypeScript 7 for each configured package with a
`versions/next/meta.json`. The `registry-npm` shim keeps only its rename notice in `next`.
Those `versions/next/api/` directories are gitignored. Authored
`versions/next` pages and released semver snapshots under `versions/<semver>/` are committed.
A new subpath needs a description in `apps/web/scripts/api-reference.mjs`, or `docs:gen` fails.

`apps/web/scripts/api-history.mjs` records first releases by import path and exported name.
A shared declaration can reach different packages or subpaths in different releases. Check the
published tarball's exports and declarations for that path, including aliases. Members inherit
their owner's date unless they shipped later. An unreleased export defaults to `next`.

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
immutable. `<Flags />`, `<PluginFlags />` and `<include>` tags are expanded to static MDX/markup at release capture
time, and numbered `versions/[0-9]*/**` directories are excluded from `.oxfmtrc.json` formatting.

## Releasing one package's complete next edition

1. Finish the package's source changes and author edits under `content/docs/<package>/versions/next/`.
   Cross-package links from `versions/next/` point at `/docs/<other>/versions/next...` (or
   `/docs/<other>/changelog`) until release capture pins them. Follow `CONTRIBUTING.md`'s
   changeset and version rules so the package's `package.json` holds the target exact semver.
2. Record the package's new exports and later members under their first release in
   `api-history.mjs` and resolve its `@since next` tags. Leave other packages' dates alone.
   Run `pnpm exec turbo run docs:gen --filter=@packall/web` in the release checkout to refresh
   `content/docs/<package>/versions/next/api/`.
3. Run `pnpm --filter @packall/web exec tsx scripts/capture-docs.tsx <package>`. It copies
   `content/docs/<package>/versions/next` to `content/docs/<package>/versions/<semver>`, freezes
   `<include>`, `<Flags />` and `<PluginFlags />`, pins `/docs/<pkg>/versions/next` links (requiring released
   editions for any cross-package `versions/next` target), sets the changelog anchor link in
   `meta.json`, and refuses to overwrite an existing version directory. `versions/next` stays
   editable for ongoing work. Unresolved API labels stop capture before schema or edition writes.
4. For `cli`, capture also copies the built `packages/cli/packall.config.schema.json` into
   `apps/web/public/schemas/<exact-cli-version>/config.json`. It refuses different bytes at
   an existing version. Only a new highest stable CLI release advances
   `schemas/latest/config.json`. Keep all earlier versions and commit the schema files
   with the edition. Ordinary site builds serve these snapshots unchanged.
5. Run `pnpm run verify`, zero-warning `pnpm run lint`, `docs:gen`, and `build`,
   then review and commit the captured snapshot. For the CLI, run `pnpm run install-smoke`
   to compare the installed package's schema with its command output. Compare the site
   build's exact file and, for a new highest stable release, `latest` with those same bytes.

## Ecosystems release

This is the maintainer checklist for [PyPI support and multi-ecosystem bundling](https://linear.app/yelev/issue/YL-86).
The [requirements and limits](requirements.md#known-gaps) describe `next`. The steps below
are pending and require the release owner's decisions.

### Keep next unpublished

Target `next` for ecosystems work. Keep `.changeset/pre.json` in `beta` mode and never land
a version commit there. CI validates pushes to `next` but runs `release` only for `main`.
Existing public versions must already be on npm and new packages (`@packall/npm`, `@packall/pypi`,
`@packall/plugin`, `@packall/host`) stay private. Wait for the stable `main` release to succeed
before syncing it into `next` through a pull request, so `next` never carries a version the
registry does not have.
See [the branch procedure](../AGENTS.md#releasing).

`scripts/release-guard.mjs` runs before Changesets publishes. For each public package with
a private dependency or peer it checks the exact version on npm. An existing version is
safe to skip. A missing version or an inconclusive registry lookup stops release. Check
the dependency list or restore registry access before proceeding. Keep the guard in place.
It does not check the branch's pre mode ([YL-166](https://linear.app/yelev/issue/YL-166)).

### Before the release branch

1. Finish the ecosystem work. [YL-164](https://linear.app/yelev/issue/YL-164) landed the
   experimental controls. `packall` warns once about unapproved PyPI use by default and
   refuses it before registry work under `--experimental-policy deny`. `pypib` prints a
   notice and the docs badge every `pypi` page. PyPI's experimental status is declared in three places, which graduation
   changes together: `bundleCommandInput.experimental` in `@packall/cli`, `experimental: true`
   on `pypibCommand`, and `experimentalPackages` in the web app's docs.
2. After item 25, get YL’s approval for the [ecosystems cleanup](https://linear.app/yelev/issue/YL-143) and complete it.
   Then complete the separate [Harness Redesign](https://linear.app/yelev/issue/YL-207),
   including the agreed implementation of the host, plugin SDK, settings and configuration.
   Design alone does not unblock [post-implementation cleanup](https://linear.app/yelev/issue/YL-218).
   Record the implementation revisions and get YL's approval for that pass.
3. After cleanup, verify [command versions](https://linear.app/yelev/issue/YL-163) with
   independently versioned packages. Check each command’s `--version` and bundle provenance
   against the package that installs it. Then run
   the [Gemini review](https://linear.app/yelev/issue/YL-200) and address accepted findings.
4. Leave the blog, RSS, migration guide and announcement to
   [release preparation](https://linear.app/yelev/issue/YL-106). Use the latest stable
   release on `main` and the final package names and APIs. Recheck the migration inventory
   below. Link the guide from the announcement and affected changelogs. Reconcile pending
   changesets against published history after the docs and review fixes
   ([YL-159](https://linear.app/yelev/issue/YL-159)). Keep published history intact.
   Edition capture rewrites only the edition tree. Before publication, point package README
   links at the corresponding released editions and verify them. Retire the temporary
   `next` notices in the root README, docs home and ecosystem guide when the commands ship.
5. Confirm the final public package list with YL. The owner sets up GitHub Actions OIDC trusted
   publishing on npm for each new package, including any first-publication bootstrap
   ([YL-161](https://linear.app/yelev/issue/YL-161)). Keep new packages private on `next`.
   Review [public preview](https://linear.app/yelev/issue/YL-204) feedback and offline trials
   for [YL's publication decision](https://linear.app/yelev/issue/YL-205). Preview access
   grants no authority to publish.

Keep the size guard, conflict reporting, verbatim wheel names, integrity checks, sdist
warnings, qualified keys and mixed-tree separation in the first release. The local
`simple/` index and ranged ZIP reads were deferrable and are implemented. `setup.cfg`,
`poetry.lock`, `pdm.lock` and `Pipfile.lock` can follow while PyPI remains experimental.

### Migration inventory

- CLI and runner links need the spec-list flag, ecosystem prefixes, fixed command installs,
  registry precedence and fallback, the platform question and Node engine floor.
- Check the `registry-npm` compatibility exports, command factory, plugin entry points,
  retained `bundleCommand`, moved npm options and exports, plain adapter `SpecParse` versus
  core `Result`, and manifest input kinds.
- Cover ecosystem-qualified keys in closures and unverified results, `packageKey`, raw specs
  and identity fields, `edges`, opaque metadata, `dist` to `dists`, registry routing and
  per-file metadata and downloads. Separate additive CLI JSON changes from the mandatory
  manifest v1 to v2 mapping for every ecosystem (registries, options and package files).

### Publication and follow-up

Coordinate the first schema URLs with the release owner in
[release preparation](https://linear.app/yelev/issue/YL-106). Use the approved release's
`@packall/cli` version for `https://packall.vercel.app/schemas/<version>/config.json`.
The manifest on `next` still names an older release that shipped without a schema.
Check the exact URL and `/schemas/latest/config.json` against the packaged file on the
release preview and again on the production site before announcing editor support.

Only after approval, cut a release branch from `next`. On that branch exit pre mode
(`pnpm exec changeset pre exit`), remove private flags for approved packages with publishing
ready, and follow [the version procedure](../AGENTS.md#releasing) and
[edition capture](#releasing-one-packages-complete-next-edition). Merge the release branch
directly into `main` for one release to `latest`. Changesets computes each package’s bump
from its own version. Review dependent patches too. Packing replaces each `workspace:*`
with the exact dependency version, so a new dependency version can require a patch even
when the dependent’s source is unchanged. Publish the announcement with the approved release.

- [PyPI graduation](https://linear.app/yelev/issue/YL-165) waits for all deferrable features,
  no open PyPI correctness bugs and several weeks of use. Remove the gate, notice and badges,
  keep old opt-ins working with the unknown-name warning and publish the second announcement.
- Package deprecations wait until the **full Harness Redesign is complete** and a published
  release has shipped a working `@packall/registry-npm` shim. Verify that release and obtain
  YL's approval before [npm deprecation and shim removal](https://linear.app/yelev/issue/YL-162).
  This is a separate owner action after release. CI's trusted publisher cannot deprecate.

## Analytics

Docs edition names do not control analytics. Umami requires a Vercel deployment,
`VERCEL_GIT_COMMIT_REF` equal to `main` or `next`, and a nonempty website ID. Script loading
and custom events share the gate. Tags distinguish `main` and `next`. URL queries and
fragments stay excluded; feature previews and local runs send no pageviews or events.

## Guide ownership

[Choosing an ecosystem](../apps/web/content/docs/guides/ecosystems.mdx) owns command
selection, prefixes and mixed examples. Link from getting started and the package overviews.
The guides own input formats, targets, layout trees, imports, registries and CI. Keep
machine output in the CLI edition and distinguish it from the manifest in the import guide.
Test links against the built pages, including fragments. Keep `versions/next` links in
authored package pages until capture. When a package has only `next`, check that its API
is generated and reachable before documenting it. `@packall/web` must depend on each
documented package so Turbo invalidates `docs:gen` when it changes. Describe subpaths
including `/command` and `/node`. Binaries do not get API pages.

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
