---
"@packall/cli": patch
---

`--platform` narrows a PyPI bundle's wheels by the names it takes for npm, `linux-x64`,
`linux-x64-musl`, `win32` or `darwin-arm64`, and `packall` also takes a wheel's own platform tag,
`manylinux_2_28_x86_64`, which it reads as the machine that tag names. A value that is neither, or
a wheel tag for an architecture PyPI does not know, is refused, and the refusal names both forms.
The flag's help no longer says it narrows only optional dependencies. In a run that bundles from npm
too, a wheel tag narrows nothing of npm's, and in a run with no PyPI spec the run warns that it is
not used:

```
warning: --platform manylinux_2_28_x86_64 is not used: this run bundles no pypi package.
```
