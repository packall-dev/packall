---
"@packall/npm": patch
---

`NpmEcosystem` and `isIncluded` narrow nothing when every `--platform` value is another ecosystem's,
such as a wheel tag in the filter's `raw`, where they had kept no platform-specific optional
dependency.
