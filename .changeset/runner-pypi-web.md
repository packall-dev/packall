---
"@packall/web": patch
---

The browser runner has `pypib`, which reaches PyPI through the same backend and transport as
`packall --experimental pypi -e pypi`, and its welcome lists it. The form tags each flag one ecosystem owns with that
ecosystem, and greys its name while the command bundles nothing from it, by the rule the run uses:
the ecosystems the specs' prefixes name, `--ecosystem` for the rest and for `--file`. A greyed flag
can still be set, and stays in the command and in a shared link. `--lockfile` offers the modes of
the ecosystem `--file` belongs to, `pylock` and `uv` under `--ecosystem pypi`. A shared link keeps
every value as written, so `?python=3.10` opens as `--python 3.10` rather than `3.1`. A file a run
writes records the command that wrote it under that command's own name, such as `pypib`. The PyPI
overview says what the runner does with PyPI, and that it reads no `pip.conf` or `.netrc`. The
privacy page lists `pypib` among the commands a counted run names. The API reference documents
`prefixedEcosystemId`, `usedEcosystems`, `namedEcosystem`, `defaultPlugin` and
`bundleCommandInput`.
