---
"@packall/cli": minor
---

**`packall` bundles PyPI packages, as an experimental feature.** Set PyPI as the default with
`packall --experimental pypi -e pypi requests==2.32.3`, or prefix a spec to mix ecosystems in one run:
`packall --experimental pypi react pypi:requests==2.32.3`. A bundle with packages from both keeps each
ecosystem's files in a directory of its own under `--layout dir`, `single` and `flat`.

PyPI's own flags carry its prefix, such as `--pypi:python`. The
[`@packall/pypi` changelog](https://packall.vercel.app/docs/pypi/changelog) says what the support
covers.
