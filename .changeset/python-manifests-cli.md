---
"@packall/cli": patch
---

`packall --file` names a requirements file among the files it reads. A file npm does not read and
PyPI does is refused with `-e pypi` and `pypib` named beside `--spec-file`.
