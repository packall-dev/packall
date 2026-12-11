---
"@packall/web": patch
---

The PyPI overview says the backend reads an index's PEP 503 HTML pages where it serves no PEP 691
JSON. `@packall/pypi`'s API reference says `make` reads both formats and asks a file's host for
the size an HTML page does not give.
