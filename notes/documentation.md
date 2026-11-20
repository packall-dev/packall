# Documentation

## Versioned editions

Documentation versions belong to packages, never to the site as a whole. Current matching
package versions are coincidental and must not couple their docs.

- `/docs` holds the unversioned general docs: introduction, getting started, guides, and
  troubleshooting. They describe the workflow shared by the CLI and the browser runner, are
  edited in place, and are never captured into a package edition. The sidebar lists them above
  a `Packages` separator, under which each package folder opens its newest released edition and
  expands to its versions plus its unversioned changelog.
- Package layouts are derived directly from `content/docs/<package>/meta.json` (`root: "package"`)
  and `content/docs/<package>/version/<edition>/meta.json` (`root: "version"`), with no
  separate catalog file. Each package's newest released semver (ignoring `next`) is its
  default landing edition.
- Unversioned package files sit directly under `<package>/`, such as `<package>/changelog.mdx`,
  which includes the package's `CHANGELOG.md` once for all versions. Viewing a package changelog
  keeps the `@packall/<pkg>` package switcher and `General docs` link while keeping `Versions`
  links collapsed to one link per version.
- Viewing a version under `/docs/<package>/version/<edition>/` renders both native dropdowns
  (package switcher and version switcher) and links `Changelog` to
  `/docs/<package>/changelog#<version-anchor>` (or `/docs/<package>/changelog` on `next`).
- `/docs/cli/version/<edition>/` owns the flag reference, JSON output, integration guide, and
  CLI API reference.
- `/docs/core/version/<edition>/` owns the engine integration guide and API reference.
- `/docs/registry-npm/version/<edition>/` owns the npm backend overview and API reference.
- `/docs/web/version/<edition>/` owns the website overview.

`packageNavigation` removes file-path projection references (`$ref`) from package root folders
so switching packages opens that package's default edition instead of projecting across
packages, and sorts version folders newest-first with `next` listed after released semvers.
Inside `DocsFrame`, `general`, `package-root`, and `package-version` views use distinct root
`$id` values so Fumadocs' `TreeContextProvider` swaps sidebars reliably on client transitions.

## Links, search and static output

`apps/web/src/features/docs/versions.ts` maintains the legacy path redirects preserved from pre-versioned docs (such as `/docs/api`, `/docs/reference/cli`, `/docs/api/cli`, `/docs/changelog/web`) plus bare `/docs/<package>` redirects to the newest released version. Unqualified links outside `/docs/` are left untouched.

For `/docs/api`, HTTP responses render its default owner (`/docs/core/version/<default>/integration`) with a canonical `<link>` and emit `canonicalize: true`. After hydration, browsers holding a fragment (such as `#run-the-command-itself` or `#present-the-command-surface`) redirect client-side to the CLI integration page with that fragment preserved.

Search tags are `<package>/<edition>` for versioned pages, `<package>` plus all of that package's editions for unversioned package pages (so changelogs are searchable within every version scope), and `general` for general docs. Static search index generation skips bare `/docs/<package>` redirect paths. `allowClear: true` and scope tags in `RootProvider` let visitors switch or widen search scopes.

`pnpm --filter @packall/web run docs:check` checks disk structure, prerendered HTML, internal
links, deferred fragment entries, native dropdowns, changelog anchors, and static search queries.
Run it after `pnpm --filter @packall/web run build`.

## Nothing is stated twice

Flags come from `packages/cli/src/descriptors.ts`, APIs from package barrels, names and source
versions from manifests, and changelogs from Changesets. Semver snapshots record flags,
includes, and resolved `version/next` links at release time instead of reading live source.

`docs:gen` validates manifests and subpath descriptions for all packages and regenerates
`content/docs/<package>/version/next/api/` via TypeScript 7 for every package with a
`version/next/meta.json`. Those `version/next/api/` directories are gitignored; authored
`version/next` pages and released semver snapshots under `version/<semver>/` are committed.
A new subpath needs a description in `apps/web/scripts/api-reference.mjs`, or `docs:gen` fails.

## Historical fidelity

Released semver editions under `content/docs/<package>/version/<semver>/` are committed and
immutable. `<Flags />` and `<include>` tags are expanded to static MDX/markup at release capture
time, and numbered `version/[0-9]*/**` directories are excluded from `.oxfmtrc.json` formatting.

## Releasing one package's complete next edition

1. Finish the package's source changes and author edits under `content/docs/<package>/version/next/`.
   Follow `CONTRIBUTING.md`'s changeset and version rules so the package's `package.json` holds
   the target exact semver.
2. Run `pnpm exec turbo run docs:gen --filter=@packall/web` in the release checkout to refresh
   `content/docs/<package>/version/next/api/`.
3. Run `pnpm --filter @packall/web exec tsx scripts/capture-docs.tsx <package>`. It copies
   `content/docs/<package>/version/next` to `content/docs/<package>/version/<semver>`, freezes
   `<include>` and `<Flags />`, pins `/docs/<pkg>/version/next` links (requiring released
   editions for any cross-package `version/next` target), sets the changelog anchor link in
   `meta.json`, and refuses to overwrite an existing version directory. `version/next` stays
   editable for ongoing work.
4. Run `pnpm run verify`, zero-warning `pnpm run lint`, `docs:gen`, `build`, and `docs:check`,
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
