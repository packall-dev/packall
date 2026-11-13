---
"@packall/web": patch
---

"Versions and platforms" has a section on Python wheels: which wheels a bundle keeps for its
interpreters, what `--platform` keeps of PyPI's, and a wheel platform tag as `--platform`. The
options reference describes `--platform` for every ecosystem, and names the PyPI tag it takes. The
API reference documents `Ecosystem.bundledFiles`, `ResolvedPackage.environments`,
`PlatformFilter`'s `raw`, `platformTargets`, a plugin's `readsPlatform`, `EcosystemHelp.platformTag`
and `parsePlatforms`, `isIncluded`, and in `@packall/pypi` the platforms `PypiEcosystem` and
`pypiPlugin` bundle for and the `requires-python` a page gives each file.
