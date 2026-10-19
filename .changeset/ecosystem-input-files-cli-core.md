---
"@packall/cli-core": minor
---

`parseLockfilePolicy(value, ecosystem)` and `lockfileCandidates(policy, directory, path, ecosystem)`
take the ecosystem whose lockfiles they look for. The `format` of a `LockfilePolicy` and of a
`LockfileCandidate` is a `string`, and a candidate for a path given to `--lockfile` has none.
