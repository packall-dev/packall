---
"@packall/cli": minor
---

`packall` takes `--no-sdist`, PyPI's own flag. A run that would bundle a PyPI release's sdist,
because none of its wheels installs on an interpreter or platform the run targets, fails instead,
naming the package, the targets and the sdist.
