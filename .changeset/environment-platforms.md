---
"@packall/cli": patch
---

Without `--pypi:python`, or `--python` under `-e pypi`, each version of a PyPI spec is bundled
only for the interpreters from 3.8 to 3.15 that its compiled wheels serve: an interpreter is left out for it when a package it needs there
publishes wheels tied to an ABI or a platform and none that installs on that interpreter, on the platform under `--platform`. `packall --experimental pypi -e pypi
numpy==2.2.6` bundles for 3.10 to 3.13. A version that would be left with none keeps every interpreter it was resolved for, with a warning. The run says which interpreters it left out for each spec, why, and how to keep one. The manifest records the interpreters kept under `options.python`, says where they came
from under `options.pythonFrom`, `--python` or `default`, and lists each spec's own under
`roots[].environments`. The command printed to run again does not name them.

Under `--platform`, each interpreter is resolved on each platform as an environment of its own,
`Python 3.12 on linux-x64`, so a dependency's marker on `sys_platform`, `platform_system`,
`os_name` or, outside Windows, `platform_machine` is decided there rather than left to the target.
