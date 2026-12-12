---
"@packall/cli-core": minor
---

`BundleCommandInput`'s `experimental` marks ecosystems as experimental. A mixed command takes the ids
it gates, gains `--experimental` and `--experimental-strict`, and refuses a run that bundles from a
gated ecosystem not named with `ExperimentalNotEnabledError`. A fixed command takes `true`, prints
the notice on every run, and adds the flag to its `packall` companion command.
`UnknownExperimentalError` is the failure `--experimental-strict` gives for a name that is not
experimental. `toJson` takes the enabled features as its `experimental` field.
