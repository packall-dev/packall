---
"@packall/web": patch
---

The browser runner has `--experimental` and `--experimental-strict`, keeps both in a shared link,
and warns about unapproved PyPI use unless the deny policy blocks it. Every page of the PyPI docs
carries an Experimental badge, and the guides and examples that bundle from PyPI with `packall`
pass `--experimental pypi`. The JSON reference documents `experimental` and
`experimental_not_enabled`.
