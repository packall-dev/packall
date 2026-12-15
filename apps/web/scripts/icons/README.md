# Runner icons

The runner reads the registered packages' `packall.display` records in
[`registrations.ts`](./registrations.ts). The built-in plugins pass the same records through
`Plugin.parseDisplay` to `Plugin.make`. Keep discovery data-only. Importing a plugin to
inspect its metadata would execute that package's code.

## Change an icon

1. Set the package manifest's `packall.display.icon` to a generic ID (`package` or `boxes`)
   or an [Iconify](https://icon-sets.iconify.design/) ID such as `logos:python`. To register
   a new package, add its public manifest to `registrations.ts` and the `icons:gen` inputs
   in [the web task graph](../../turbo.json).
2. Run `pnpm --filter @packall/web icons:sync` with network access. It reads the collection
   index at the commit pinned in [`sync.ts`](./sync.ts), downloads only matching collections,
   replaces `catalog.json` with the requested entries and prints their SHA-256 digests.
   Changing the pin requires reviewing any changed entries again.
3. Review the SVG and its provenance before copying its digest into `approvals.json`. Reject
   scripts, event attributes, embedded documents, external references and unexpected styling.
   Check [the collection license](https://github.com/iconify/icon-sets/blob/master/collections.md)
   and the owner's terms for this use. Include any required license text, credits and
   exceptions in the approval's `notice`. Remove obsolete approvals. Leave an icon unapproved
   if the rights or artwork are unclear. A disclaimer cannot grant permission.
4. Run `pnpm --filter @packall/web icons:gen` and inspect `public/third-party-notices.txt`
   and `public/runner-icons/`. Commit the manifest, catalog and approvals. The outputs are
   generated locally. Turbo runs this offline step before dev, build, check and test.

The generator emits only registered, approved artwork. An absent or changed entry warns
and leaves the text label intact. The browser uses an exact lookup in the generated table
and lazy-loads same-origin files named by digest. Metadata never supplies a path or URL.

The [npm logo policy](https://docs.npmjs.com/policies/logos-and-usage/#the-npm-logos)
requires permission, so npm uses the generic package. The
[Python Software Foundation](https://www.python.org/psf/trademarks-faq/) reserves the PyPI
logo. The unmodified Python mark identifies the ecosystem beside the explicit PyPI label.
